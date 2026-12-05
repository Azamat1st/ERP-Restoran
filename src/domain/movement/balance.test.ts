// История 77 (R15): остаток = сумма движений по точке и товару после закупки, приёмки, отгрузки, выдачи, выпуска, списания,
// возврата поставщику, возврата на склад, пересчёта, прихода без заказа, заказа с накладной — с исправлениями и отменами.
// Инвентаризация — в inventory-balance.test.ts (исполнитель B).
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { stockMovements } from '@/db/schema';
import { getBalances } from '@/domain/ledger';
import type { Ctx, Id } from '@/domain/platform/types';
import { cancelPurchase, submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, correctReceipt, getBlindSheet, receiveUnplanned, recount, submitInvoice } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World, deactivateRestWorker } from '@/testkit';
import { cancelRecent, cancelTransfer, correctTransfer, issueToWorker, recordOutput, returnToSupplier, ship, writeOff } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const at = T0.toISOString();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const key = () => randomUUID();

/** Сумма движений — прямо из журнала движений, мимо функций остатка. */
async function movementSum(locationId: Id, productId: Id): Promise<number> {
  const [r] = await getDb().select({ s: sql<string>`coalesce(sum(${stockMovements.qtyDelta}), 0)` }).from(stockMovements)
    .where(and(eq(stockMovements.locationId, locationId), eq(stockMovements.productId, productId)));
  return Math.round(Number(r.s) * 1000) / 1000;
}

/** Остаток с экрана «Остатки» (ledger.getBalances). */
async function shown(locationId: Id, productId: Id): Promise<number> {
  return data(await getBalances(w.ctx.admin, { locationId })).find((r) => r.productId === productId)?.qty ?? 0;
}

async function receive(ctx: Ctx, documentId: Id, qty: number) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  return data(await confirmReceipt(ctx, { idempotencyKey: key(), documentId, photoIds: [], clientCreatedAt: at,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })) }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
});

describe('остаток = сумма движений (история 77)', () => {
  it('закупка → приёмка → исправление → отгрузка → исправление → выдача, выпуск, списание, возврат → отмены', async () => {
    const rice = w.products.rice;
    const check = async (label: string, wh: number, cex: number) => {
      const got = [await movementSum(w.loc.warehouse, rice), await shown(w.loc.warehouse, rice), await movementSum(w.loc.cex, rice), await shown(w.loc.cex, rice)];
      expect([label, ...got]).toEqual([label, wh, wh, cex, cex]);
    };
    const purchase = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 50_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: rice, qty: 50, unit: null, pricePerUnit: 1000, priceConfirmed: true }],
      photos: [{ fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' }], clientCreatedAt: at }));
    await check('закупка в пути — остатка ещё нет', 0, 0);
    const { receiptId } = await receive(w.ctx.warehouse, purchase.documentId, 48);
    await check('склад принял 48', 48, 0);
    data(await correctReceipt(w.ctx.admin, { idempotencyKey: key(), receiptId, expectedRevision: 1, lines: [{ lineId: null, productId: rice, qty: 50 }], reason: 'пересчитали мешки' }));
    await check('админ исправил приёмку на 50', 50, 0);

    const shipped = data(await ship(w.ctx.warehouse, { idempotencyKey: key(), kind: 'without_request', requestId: null, toLocationId: w.loc.cex,
      lines: [{ productId: rice, qty: 10 }], reasonCode: null, reasonText: 'для цеха', photoIds: [],
      carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: at }));
    await check('отгрузка 10 в цех', 40, 0);
    data(await correctTransfer(w.ctx.warehouse, { idempotencyKey: key(), documentId: shipped.documentId, expectedRevision: 1, lines: [{ productId: rice, qty: 8 }], reason: null }));
    await check('склад исправил отгрузку на 8 до приёмки', 42, 0);
    await receive(w.ctx.cex, shipped.documentId, 8);
    await check('цех принял 8', 42, 8);

    const cexWorker = w.workers.cexWorkers[0];
    const issued = data(await issueToWorker(w.ctx.cex, { idempotencyKey: key(), workerId: cexWorker.id, pin: cexWorker.pin, lines: [{ productId: rice, qty: 3 }],
      overdraftConfirmed: false, clientCreatedAt: at }));
    await check('выдача работнику 3', 42, 5);
    const output = data(await recordOutput(w.ctx.cex, { idempotencyKey: key(), lines: [{ productId: rice, qty: 4 }], clientCreatedAt: at }));
    await check('выпуск 4 (вернул неиспользованное)', 42, 9);
    const off = data(await writeOff(w.ctx.cex, { idempotencyKey: key(), lines: [{ productId: rice, qty: 2 }], reasonCode: 'spoiled', reasonText: null,
      photoIds: [await fakePhoto(w.ctx.cex, { purpose: 'damage' })], overdraftConfirmed: false, clientCreatedAt: at }));
    await check('списание 2', 42, 7);
    const ret = data(await returnToSupplier(w.ctx.warehouse, { idempotencyKey: key(), supplierId: w.suppliers.dairy, purchaseDocumentId: purchase.documentId,
      lines: [{ productId: rice, qty: 5 }], reasonCode: 'defect', reasonText: null, photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'damage' })],
      overdraftConfirmed: false, clientCreatedAt: at }));
    await check('возврат поставщику 5', 37, 7);

    data(await cancelRecent(w.ctx.cex, { documentId: output.documentId }));
    await check('автор отменил выпуск', 37, 3);
    data(await cancelRecent(w.ctx.admin, { documentId: issued.documentId, reason: 'не тот работник' }));
    await check('админ отменил выдачу', 37, 6);
    data(await cancelRecent(w.ctx.cex, { documentId: off.documentId, reason: 'нашлось' }));
    await check('автор отменил списание', 37, 8);
    data(await cancelRecent(w.ctx.warehouse, { documentId: ret.documentId }));
    await check('автор отменил возврат поставщику', 42, 8);
  });

  it('заказ с накладной → отмена закупки → приход без заказа → пересчёт → отмена отгрузки → исправление после приёмки → возврат на склад', async () => {
    const rice = w.products.rice;
    // У ресторана нет экрана «Остатки» (ledger.balances.noStock) — его остаток сверяем только по сумме движений.
    const check = async (label: string, wh: number, cex: number, rest: number) => {
      const got = [await movementSum(w.loc.warehouse, rice), await shown(w.loc.warehouse, rice), await movementSum(w.loc.cex, rice), await shown(w.loc.cex, rice),
        await movementSum(w.loc.rest1, rice)];
      expect([label, ...got]).toEqual([label, wh, wh, cex, cex, rest]);
    };
    const purchase = async (kind: 'self' | 'supplier_order', toLocationId: Id, qty: number, pricePerUnit: number) => submitPurchase(w.ctx.purchaser, {
      idempotencyKey: key(), kind, supplierId: w.suppliers.dairy, toLocationId, invoiceNumber: null, noReceipt: false,
      receiptTotal: kind === 'self' ? qty * pricePerUnit : null, totalMismatchReason: null, deliveryDate: kind === 'self' ? null : '2026-12-05', deliveryNote: null,
      lines: [{ productId: rice, qty, unit: null, pricePerUnit, priceConfirmed: true }], clientCreatedAt: at,
      photos: kind === 'self' ? [{ fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' as const }] : [] });
    const shipToCex = async (qty: number) => data(await ship(w.ctx.warehouse, { idempotencyKey: key(), kind: 'without_request', requestId: null,
      toLocationId: w.loc.cex, lines: [{ productId: rice, qty }], reasonCode: null, reasonText: 'для цеха', photoIds: [],
      carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: at }));

    const order = data(await purchase('supplier_order', w.loc.warehouse, 50, 1000));
    await check('заказ поставщику — остатка ещё нет', 0, 0, 0);
    const counted = await receive(w.ctx.warehouse, order.documentId, 50);
    expect(counted.next).toBe('invoice');
    await check('склад посчитал заказ: 50', 50, 0, 0);
    data(await submitInvoice(w.ctx.warehouse, { receiptId: counted.receiptId, invoiceNumber: 'Н-1', invoiceTotal: 50_000,
      photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'invoice' })], lines: [{ productId: rice, incomingLineId: null, invoiceQty: 50, invoicePrice: 1000 }] }));
    await check('накладная остаток не меняет', 50, 0, 0);
    const doomed = data(await purchase('self', w.loc.warehouse, 20, 1000));
    data(await cancelPurchase(w.ctx.purchaser, { documentId: doomed.documentId, reason: 'дубль' }));
    await check('закупку отменили до приёмки — движений нет', 50, 0, 0);

    data(await receiveUnplanned(w.ctx.cex, { idempotencyKey: key(), supplierId: w.suppliers.dairy, photoIds: [], clientCreatedAt: at,
      lines: [{ lineId: null, productId: rice, qty: 6 }] }));
    await check('цех: приход без заказа 6', 50, 6, 0);

    const toRest = data(await purchase('self', w.loc.rest1, 50, 4000));
    const blind = await receive(w.ctx.rest1, toRest.documentId, 45);
    await check('ресторан вслепую насчитал 45', 50, 6, 45);
    data(await recount(w.ctx.rest1, { idempotencyKey: key(), receiptId: blind.receiptId, lines: [{ productId: rice, qty: 50 }] }));
    await check('пересчёт: 50', 50, 6, 50);

    const wrong = await shipToCex(10);
    await check('отгрузка 10 в цех', 40, 6, 50);
    data(await cancelTransfer(w.ctx.warehouse, { documentId: wrong.documentId, reason: 'не та машина' }));
    await check('склад отменил отгрузку до приёмки', 50, 6, 50);

    const sent = await shipToCex(10);
    await receive(w.ctx.cex, sent.documentId, 10);
    await check('цех принял 10', 40, 16, 50);
    data(await correctTransfer(w.ctx.admin, { idempotencyKey: key(), documentId: sent.documentId, expectedRevision: 1, lines: [{ productId: rice, qty: 12 }],
      reason: 'отгрузили 12' }));
    await check('админ исправил отгрузку на 12 после приёмки — меняется только склад', 38, 16, 50);

    const back = data(await ship(w.ctx.rest1, { idempotencyKey: key(), kind: 'return', requestId: null, toLocationId: w.loc.warehouse,
      lines: [{ productId: rice, qty: 4 }], reasonCode: 'excess', reasonText: null, photoIds: [], carrier: { text: 'водитель ресторана' },
      overdraftConfirmed: false, clientCreatedAt: at }));
    await check('ресторан вернул 4 на склад — в пути', 38, 16, 46);
    await receive(w.ctx.warehouse, back.documentId, 4);
    await check('склад принял возврат', 42, 16, 46);
  });
});
