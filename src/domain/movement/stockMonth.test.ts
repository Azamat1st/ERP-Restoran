// Закрытый месяц по товару (часть A1, решение 6; R12): закрытие учредителем, отказ правок и отмен закрытого месяца,
// просьба → решение учредителя → правка с `closedEditId`; закупки, накладная и приёмка покупателем остаются открытыми.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db/client';
import { reviseDocument } from '@/domain/ledger';
import { decideClosedEdit, requestClosedEdit } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { cancelPurchase, submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, correctReceipt, getBlindSheet, submitInvoice } from '@/domain/receiving';
import * as recountWindow from '@/domain/receiving/window';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import {
  cancelInventory, cancelRecent, cancelTransfer, closeStockMonth, correctTransfer, finishInventory, getStockEditState, listStockMonths,
  requestStockEdit, saveInventoryCounts, ship, startInventory, writeOff,
} from './index';

let w: World;
const NOV = new Date('2026-11-10T09:00:00Z');
const DEC = new Date('2026-12-05T09:00:00Z');
const key = () => randomUUID();
type R = { ok: boolean; error?: { code: string; messageKey?: string } };
/** Код и ключ ошибки; общий ключ кода (`errors.*`) не пишется. */
const code = (r: R) => (r.ok ? 'OK' : r.error!.messageKey && !r.error!.messageKey.startsWith('errors.') ? `${r.error!.code} ${r.error!.messageKey}` : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const MONTH_CLOSED = 'CONFLICT ledger.err.monthClosed';

async function purchaseRice(kind: 'self' | 'supplier_order', qty: number) {
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind, supplierId: w.suppliers.dairy, toLocationId: w.loc.warehouse,
    invoiceNumber: null, noReceipt: false, receiptTotal: kind === 'self' ? qty * 1000 : null, totalMismatchReason: null,
    deliveryDate: kind === 'self' ? null : '2026-11-10', deliveryNote: null, clientCreatedAt: NOV.toISOString(),
    lines: [{ productId: w.products.rice, qty, unit: null, pricePerUnit: 1000, priceConfirmed: true }],
    photos: kind === 'self' ? [{ fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' as const }] : [] })).documentId;
}

async function receive(ctx: Ctx, documentId: Id, qty: number) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  return data(await confirmReceipt(ctx, { idempotencyKey: key(), documentId, photoIds: [], clientCreatedAt: NOV.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })) }));
}

const shipToRest = async (qty: number) => data(await ship(w.ctx.warehouse, { idempotencyKey: key(), kind: 'without_request', requestId: null,
  toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty }], reasonCode: null, reasonText: 'в ресторан', photoIds: [],
  carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: NOV.toISOString() })).documentId;

/** Ноябрь: склад принял 50 кг риса и отгрузил 10 в ресторан (в пути). Потом декабрь и закрытый ноябрь. */
async function novemberClosed(): Promise<{ receiptId: Id; transferId: Id }> {
  w.setNow(NOV);
  const { receiptId } = await receive(w.ctx.warehouse, await purchaseRice('self', 50), 50);
  const transferId = await shipToRest(10);
  w.setNow(DEC);
  data(await closeStockMonth(w.ctx.admin, { month: '2026-11' }));
  return { receiptId, transferId };
}

const fixTransfer = (ctx: Ctx, documentId: Id, closedEditId?: Id) => correctTransfer(ctx, { idempotencyKey: key(), documentId, expectedRevision: 1,
  lines: [{ productId: w.products.rice, qty: 8 }], reason: 'ошибся', closedEditId });

const eventData = async (documentId: Id, kind: string) => (await getDb().execute(sql`SELECT data FROM document_events
  WHERE document_id = ${documentId} AND kind = ${kind} ORDER BY id DESC LIMIT 1`)).rows[0]?.data as Record<string, unknown> | undefined;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
});

describe('закрытие месяца', () => {
  it('учредитель закрывает прошедший месяц, повтор — та же строка; текущий — VALIDATION; остальные — FORBIDDEN', async () => {
    await novemberClosed();
    const again = data(await closeStockMonth(w.ctx.admin2, { month: '2026-11' }));
    expect(again.replayed).toBe(true);
    const rows = (await getDb().execute(sql`SELECT count(*)::int AS n FROM closed_periods WHERE kind = 'stock_month' AND scope_key = 'network' AND period_key = '2026-11'`)).rows;
    expect(rows[0]).toEqual({ n: 1 });
    expect(code(await closeStockMonth(w.ctx.admin, { month: '2026-12' }))).toBe('VALIDATION movement.stockMonth.err.notEnded');
    expect(code(await closeStockMonth(w.ctx.admin, { month: '2027-01' }))).toBe('VALIDATION movement.stockMonth.err.notEnded');
    for (const ctx of [w.ctx.chief, w.ctx.warehouse, w.ctx.rest1, w.ctx.purchaser]) expect(code(await closeStockMonth(ctx, { month: '2026-10' }))).toBe('FORBIDDEN');
  });

  it('пока у приёмки месяца открыто окно пересчёта — CONFLICT movement.stockMonth.err.recountOpen; окно закрылось — месяц закрывается', async () => {
    w.setNow(NOV);
    await receive(w.ctx.warehouse, await purchaseRice('self', 50), 50);
    await receive(w.ctx.rest1, await shipToRest(10), 7); // 7 из 10 — вне допуска: у приёмки ресторана открыто окно пересчёта
    w.setNow(DEC);
    // Правило receiving держит окно только в день приёмки, и прошедший месяц его не застаёт. Здесь окно живёт, как будто день
    // приёмки ещё идёт (прочие условия правила — те же): закрытие обязано спросить правило владельца, а не свою копию.
    const rule = recountWindow.isRecountWindowOpen;
    const spy = vi.spyOn(recountWindow, 'isRecountWindowOpen').mockImplementation((s) => (s ? rule({ ...s, now: s.receipt.createdAt }) : false));
    try {
      expect(code(await closeStockMonth(w.ctx.admin, { month: '2026-11' }))).toBe('CONFLICT movement.stockMonth.err.recountOpen');
    } finally {
      spy.mockRestore();
    }
    expect(data(await closeStockMonth(w.ctx.admin, { month: '2026-11' })).replayed).toBe(false);
  });

  it('список месяцев: от первого документа до прошлого; гл. бухгалтер видит без кнопки, приёмщик — FORBIDDEN', async () => {
    await novemberClosed();
    const months = data(await listStockMonths(w.ctx.admin));
    expect(months.map((m) => [m.month, m.closed, m.canClose])).toEqual([['2026-11', true, false]]);
    expect([typeof months[0].closedBy, typeof months[0].closedAt]).toEqual(['string', 'string']);
    const chief = data(await listStockMonths(w.ctx.chief));
    expect(chief.map((m) => [m.month, m.canClose])).toEqual([['2026-11', false]]);
    expect(code(await listStockMonths(w.ctx.warehouse))).toBe('FORBIDDEN');
  });

  it('просить правку закрытого месяца денежной командой нельзя — только по документу', async () => {
    expect(code(await requestClosedEdit(w.ctx.chief, { idempotencyKey: key(), kind: 'stock_month', scopeKey: 'network', periodKey: '2026-11', reason: 'хочу' })))
      .toBe('VALIDATION');
  });
});

describe('правки и отмены закрытого месяца', () => {
  it('исправление и отмена отгрузки, исправление приёмки, «Отменить запись», отмена инвентаризации — CONFLICT ledger.err.monthClosed', async () => {
    w.setNow(NOV);
    const { receiptId } = await receive(w.ctx.warehouse, await purchaseRice('self', 50), 50);
    const inTransit = await shipToRest(10);
    const off = data(await writeOff(w.ctx.warehouse, { idempotencyKey: key(), lines: [{ productId: w.products.rice, qty: 1 }], reasonCode: 'spoiled',
      reasonText: null, photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'damage' })], overdraftConfirmed: false, clientCreatedAt: NOV.toISOString() })).documentId;
    const { inventoryId } = data(await startInventory(w.ctx.warehouse, { idempotencyKey: key() }));
    data(await saveInventoryCounts(w.ctx.warehouse, { inventoryId, counts: [{ productId: w.products.rice, qty: 38 }] }));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    w.setNow(DEC);
    data(await closeStockMonth(w.ctx.admin, { month: '2026-11' }));

    expect(code(await fixTransfer(w.ctx.warehouse, inTransit))).toBe(MONTH_CLOSED);
    expect(code(await cancelTransfer(w.ctx.warehouse, { documentId: inTransit, reason: 'не поедет' }))).toBe(MONTH_CLOSED);
    expect(code(await correctReceipt(w.ctx.admin, { idempotencyKey: key(), receiptId, expectedRevision: 1,
      lines: [{ lineId: null, productId: w.products.rice, qty: 48 }], reason: 'пересчитали' }))).toBe(MONTH_CLOSED);
    expect(code(await cancelRecent(w.ctx.admin, { documentId: off, reason: 'ошибка' }))).toBe(MONTH_CLOSED);
    expect(code(await cancelInventory(w.ctx.admin, { inventoryId, reason: 'пересчитаем' }))).toBe(MONTH_CLOSED);
    const state = data(await getStockEditState(w.ctx.warehouse, { documentId: inTransit }));
    expect(state).toEqual({ month: '2026-11', closed: true, permit: null, canRequest: true });
  });

  it('закупки, накладная с теми же количествами и приёмка покупателем (`acceptance`) закрытого месяца проходят', async () => {
    w.setNow(NOV);
    const order = await purchaseRice('supplier_order', 20);
    const counted = await receive(w.ctx.warehouse, order, 20);
    const pending = await purchaseRice('self', 5);
    w.setNow(DEC);
    data(await closeStockMonth(w.ctx.admin, { month: '2026-11' }));
    data(await submitInvoice(w.ctx.warehouse, { receiptId: counted.receiptId, invoiceNumber: 'Н-1', invoiceTotal: 20_000,
      photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'invoice' })], lines: [{ productId: w.products.rice, incomingLineId: null, invoiceQty: 20, invoicePrice: 1000 }] }));
    data(await cancelPurchase(w.ctx.purchaser, { documentId: pending, reason: 'дубль' }));
    expect(data(await getStockEditState(w.ctx.purchaser, { documentId: pending })).closed).toBe(false);
    const transferId = await (async () => { w.setNow(NOV); const id = await shipToRest(3); w.setNow(DEC); return id; })();
    await withTx(async (tx) => reviseDocument(tx, w.ctx.admin, { documentId: transferId, reason: null, kind: 'acceptance',
      lines: [{ productId: w.products.rice, qty: 2 }] }));
    expect(code(await withTx(async (tx) => reviseDocument(tx, w.ctx.admin, { documentId: transferId, reason: null,
      lines: [{ productId: w.products.rice, qty: 1 }] })).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.error })))).toBe(MONTH_CLOSED);
  });
});

describe('разрешение учредителя', () => {
  it('просьба → ждёт; без разрешения и с неутверждённым — отказ; после «Разрешить» правка проходит, closedEditId в событии', async () => {
    const { transferId } = await novemberClosed();
    const asked = data(await requestStockEdit(w.ctx.warehouse, { idempotencyKey: key(), documentId: transferId, reason: 'отгрузили 8, а не 10' }));
    expect(asked.state.complete).toBe(false);
    const alert = (await getDb().execute(sql`SELECT document_id, location_id, data FROM alerts WHERE type = 'closed_period_edit'`)).rows[0] as
      { document_id: string; location_id: string; data: Record<string, unknown> };
    expect([alert.document_id, alert.location_id, alert.data.kind, alert.data.period, alert.data.docType]).toEqual([transferId, w.loc.warehouse, 'stock_month', '2026-11', 'transfer']);
    expect(data(await getStockEditState(w.ctx.warehouse, { documentId: transferId })).permit?.state).toBe('pending');
    expect(code(await fixTransfer(w.ctx.warehouse, transferId, asked.requestId))).toBe('CONFLICT money.err.closedEditNotApproved');

    data(await decideClosedEdit(w.ctx.admin, { requestId: asked.requestId, decision: 'approved' }));
    expect(data(await getStockEditState(w.ctx.warehouse, { documentId: transferId })).permit?.state).toBe('approved');
    expect(code(await fixTransfer(w.ctx.warehouse, transferId))).toBe(MONTH_CLOSED);
    data(await fixTransfer(w.ctx.warehouse, transferId, asked.requestId));
    expect((await eventData(transferId, 'revised'))?.closedEditId).toBe(asked.requestId);
    data(await cancelTransfer(w.ctx.warehouse, { documentId: transferId, reason: 'не поедет', closedEditId: asked.requestId }));
    expect((await eventData(transferId, 'cancelled'))?.closedEditId).toBe(asked.requestId);
  });

  it('разрешение на другой документ — CONFLICT; отказ виден на карточке', async () => {
    const { receiptId, transferId } = await novemberClosed();
    const forTransfer = data(await requestStockEdit(w.ctx.warehouse, { idempotencyKey: key(), documentId: transferId, reason: 'нужна правка' }));
    data(await decideClosedEdit(w.ctx.admin, { requestId: forTransfer.requestId, decision: 'approved' }));
    expect(code(await correctReceipt(w.ctx.admin, { idempotencyKey: key(), receiptId, expectedRevision: 1, closedEditId: forTransfer.requestId,
      lines: [{ lineId: null, productId: w.products.rice, qty: 48 }], reason: 'пересчитали' }))).toBe('CONFLICT money.err.closedEditOtherDocument');
    const forReceipt = data(await requestStockEdit(w.ctx.warehouse, { idempotencyKey: key(), documentId: receiptId, reason: 'пересчитали мешки' }));
    data(await decideClosedEdit(w.ctx.admin, { requestId: forReceipt.requestId, decision: 'rejected', comment: 'нет' }));
    expect(data(await getStockEditState(w.ctx.warehouse, { documentId: receiptId })).permit?.state).toBe('rejected');
  });

  it('чужая точка просит — FORBIDDEN, не видит — NOT_FOUND; открытый месяц — CONFLICT; повтор ключа; учредитель — разрешено сразу', async () => {
    const { receiptId, transferId } = await novemberClosed();
    expect(code(await requestStockEdit(w.ctx.rest1, { idempotencyKey: key(), documentId: transferId, reason: 'не наше' }))).toBe('FORBIDDEN');
    expect(code(await requestStockEdit(w.ctx.cex, { idempotencyKey: key(), documentId: receiptId, reason: 'не наше' }))).toBe('NOT_FOUND');
    expect(code(await requestStockEdit(w.ctx.chief, { idempotencyKey: key(), documentId: receiptId, reason: 'бухгалтер' }))).toBe('NOT_FOUND');
    const k = key();
    const first = data(await requestStockEdit(w.ctx.warehouse, { idempotencyKey: k, documentId: receiptId, reason: 'пересчитали мешки' }));
    const again = await requestStockEdit(w.ctx.warehouse, { idempotencyKey: k, documentId: receiptId, reason: 'пересчитали мешки' });
    expect([again.ok && again.replayed, again.ok && again.data.requestId]).toEqual([true, first.requestId]);
    const own = data(await requestStockEdit(w.ctx.admin, { idempotencyKey: key(), documentId: receiptId, reason: 'правлю сам' }));
    expect(own.state.complete).toBe(true);
    data(await correctReceipt(w.ctx.admin, { idempotencyKey: key(), receiptId, expectedRevision: 1, closedEditId: own.requestId,
      lines: [{ lineId: null, productId: w.products.rice, qty: 48 }], reason: 'пересчитали' }));
    w.setNow(DEC);
    const fresh = await shipToRest(2);
    expect(code(await requestStockEdit(w.ctx.warehouse, { idempotencyKey: key(), documentId: fresh, reason: 'декабрь' }))).toBe('CONFLICT movement.stockMonth.err.notClosed');
  });
});
