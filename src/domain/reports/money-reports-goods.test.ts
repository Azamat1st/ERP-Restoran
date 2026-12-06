// ОПиУ: «продукты» — принятое по цене оценки (количество × цена оценки), строка вида goods отрицательная; «Долги поставщикам»: управляющий после приёмки видит строку своей точки.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { suppliers } from '@/db/schema';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { ship } from '@/domain/movement';
import type { Ctx, Id } from '@/domain/platform/types';
import { pnlTotal } from './defs/pnl';
import { runReport } from './index';

let w: World;
const PRICE = 100_000;
const QTY = 3;
const WIDE = { period: { from: '2000-01-01', to: '2099-12-31' } };

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => {
  if (!r.ok) throw new Error(r.error.code);
  return r.data;
};
const rows = async (ctx: Ctx, reportId: 'pnl' | 'supplier_debts', filters: Record<string, unknown> = {}) => must(await runReport(ctx, { reportId, filters })).rows;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await getDb().update(suppliers).set({ paymentDelayDays: 7 }).where(eq(suppliers.id, w.suppliers.meatYard));
});

/** Закупка в долг (рис: количество × цена) на ресторан 1 и приёмка управляющим целиком. */
async function purchaseAndReceive(): Promise<string> {
  const who = w.ctx.purchaser;
  const photo = await fakePhoto(who, { purpose: 'receipt' });
  const bought = must(await submitPurchase(who, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
    noReceipt: false, receiptTotal: PRICE * QTY, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
    lines: [{ productId: w.products.rice, qty: QTY, pricePerUnit: PRICE, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: who.now.toISOString() })) as { documentId: string };
  const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: bought.documentId }));
  must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: bought.documentId,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: QTY })), photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString() }));
  return bought.documentId;
}

describe('ОПиУ: продукты по цене оценки', () => {
  it('принятое точкой даёт строку goods: минус количество × цена оценки (последняя закупка), у точки без приёмок строки нет', async () => {
    await purchaseAndReceive();
    const goods = (await rows(w.ctx.chief, 'pnl', WIDE)).filter((r) => r.kind === 'goods');
    expect(goods).toHaveLength(1);
    expect(goods[0]).toMatchObject({ location: 'Ресторан 1', amount: -(QTY * PRICE) });
  });
});

describe('«Долги поставщикам»: управляющий', () => {
  it('после приёмки управляющий точки видит строку своей точки, управляющий другой точки — нет', async () => {
    expect(await rows(w.ctx.rest1, 'supplier_debts')).toHaveLength(0);
    await purchaseAndReceive();
    const own = await rows(w.ctx.rest1, 'supplier_debts');
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ remaining: PRICE * QTY });
    expect(await rows(w.ctx.rest2, 'supplier_debts')).toHaveLength(0);
  });
});

/** Закупка на склад или в цех (рис 3 × 100 000), приёмка там, отгрузка всего в ресторан 1 и приёмка рестораном. */
async function buyAndMoveToRest1(hub: 'warehouse' | 'cex'): Promise<void> {
  const who = w.ctx.purchaser;
  const sender = w.ctx[hub];
  const photo = await fakePhoto(who, { purpose: 'receipt' });
  const bought = must(await submitPurchase(who, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc[hub], invoiceNumber: null,
    noReceipt: false, receiptTotal: PRICE * QTY, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: QTY, pricePerUnit: PRICE, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: who.now.toISOString() })) as { documentId: Id };
  await receiveAll(sender, bought.documentId);
  const shipped = must(await ship(sender, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
    lines: [{ productId: w.products.rice, qty: QTY }], reasonCode: null, reasonText: 'в ресторан', photoIds: [], carrier: { unsignedReason: 'грузчик ушёл' },
    overdraftConfirmed: true, clientCreatedAt: sender.now.toISOString() }));
  await receiveAll(w.ctx.rest1, shipped.documentId);
}

async function receiveAll(ctx: Ctx, documentId: Id): Promise<void> {
  const sheet = must(await getBlindSheet(ctx, { documentId }));
  must(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: QTY })),
    photoIds: [], clientCreatedAt: ctx.now.toISOString() }));
}

// Условие ревью 03: прибыль для распределения (итог сети ОПиУ, `pnlTotal`) считает товар один раз — по приёмке закупки,
// а не ещё раз по приёмке перемещения в ресторан. Строки точек и итог с выбранной точкой не меняются.
describe('ОПиУ, итог сети: товар считается один раз', () => {
  it.each(['warehouse', 'cex'] as const)('%s → ресторан: строки точек по −300 000, итог сети и pnlTotal — −300 000, итог с фильтром ресторана — −300 000', async (hub) => {
    await buyAndMoveToRest1(hub);
    const hubName = hub === 'warehouse' ? 'Склад' : 'Цех';
    const report = must(await runReport(w.ctx.chief, { reportId: 'pnl', filters: WIDE }));
    const goods = report.rows.filter((r) => r.kind === 'goods').map((r) => [r.location, r.amount]).sort();
    expect(goods).toEqual([[hubName, -(QTY * PRICE)], ['Ресторан 1', -(QTY * PRICE)]].sort());
    expect(report.totals?.amount).toBe(-(QTY * PRICE));
    expect(await pnlTotal(w.ctx.chief, WIDE.period)).toBe(-(QTY * PRICE));
    const point = must(await runReport(w.ctx.chief, { reportId: 'pnl', filters: { ...WIDE, location: w.loc.rest1 } }));
    expect(point.totals?.amount).toBe(-(QTY * PRICE));
  });
});
