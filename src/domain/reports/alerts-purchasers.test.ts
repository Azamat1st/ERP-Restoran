// Отчёты админа «Тревоги» и «Закупщики» (§12): колонки, фильтры, числа на разобранном вручную дне.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, explain, raise } from '@/domain/alerts';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { runReport } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const DAY = { from: '2026-12-05', to: '2026-12-05' };
const HOUR = 3_600_000;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const report = async (reportId: 'alerts' | 'purchasers', filters: Record<string, unknown> = {}) =>
  data(await runReport(w.ctx.admin, { reportId, filters: { period: DAY, ...filters } }));

const raiseAt = (at: Date, locationId: Id, productId: Id) => withTx(async (tx) => (await raise(tx, { type: 'price_growth', dedupeKey: randomUUID(), at,
  locationId, productId, responsibleUserId: w.ctx.purchaser.actor.userId, data: {} })).alertId);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('alerts — тревоги (§12)', () => {
  /** Рис в ресторане: открыта 3 ч и решена «Принято»; вода на складе: спросили закупщика, он объяснил — открыта 1,5 ч; вчерашняя — вне периода. */
  async function day() {
    const rice = await raiseAt(new Date(T0.getTime() - 3 * HOUR), w.loc.rest1, w.products.rice);
    data(await act(w.ctx.admin, { alertId: rice, actionId: 'accepted' }));
    const water = await raiseAt(new Date(T0.getTime() - 1.5 * HOUR), w.loc.warehouse, w.products.water);
    data(await act(w.ctx.admin, { alertId: water, actionId: 'ask_purchaser' }));
    data(await explain(w.ctx.purchaser, { alertId: water, text: 'поставщик поднял цену' }));
    await raiseAt(new Date('2026-12-03T06:00:00Z'), w.loc.rest1, w.products.rice);
  }
  const shape = (rows: Record<string, unknown>[]) =>
    rows.map((r) => [r.alertType, r.location, r.responsible, r.openHours, r.explanation, r.resolution, r.resolvedBy, r.resolvedAt].join(' | '));

  it('строка на тревогу за период, новые сверху: открыта (ч), объяснение, решение, кто и когда', async () => {
    await day();
    expect(shape((await report('alerts')).rows)).toEqual([
      'price_growth | Склад | Закупщик 1 | 1.5 | поставщик поднял цену |  |  | ',
      `price_growth | Ресторан 1 | Закупщик 1 | 3 |  | accepted | Админ 1 | ${T0.toISOString()}`,
    ]);
  });

  it('фильтры «Точка», «Товар», «Статус»', async () => {
    await day();
    expect(shape((await report('alerts', { location: w.loc.warehouse })).rows)).toHaveLength(1);
    expect((await report('alerts', { product: w.products.rice })).rows.map((r) => r.location)).toEqual(['Ресторан 1']);
    expect((await report('alerts', { status: 'resolved' })).rows.map((r) => r.resolution)).toEqual(['accepted']);
    expect((await report('alerts', { status: 'open' })).rows.map((r) => r.location)).toEqual(['Склад']);
  });
});

describe('purchasers — закупщики (§12)', () => {
  async function buy(ctx: Ctx, toLocationId: Id, productId: Id, qty: number, pricePerUnit: number, noReceipt = false): Promise<Id> {
    const photo = await fakePhoto(ctx, noReceipt ? { purpose: 'goods' } : undefined);
    return data(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId,
      invoiceNumber: null, noReceipt, receiptTotal: noReceipt ? null : qty * pricePerUnit, totalMismatchReason: null, deliveryDate: null,
      deliveryNote: null, lines: [{ productId, qty, unit: null, pricePerUnit, priceConfirmed: true }], clientCreatedAt: T0.toISOString(),
      photos: [{ fileId: photo, role: noReceipt ? 'goods' as const : 'receipt' as const }] })).documentId;
  }
  /** Закупщик 1: рис на склад 50 × 1 000 (принято 48 → расхождение −2 000) и рис в ресторан без чека 30 × 1 400 (+40% → тревога роста цены).
   *  Закупщик 2: вода во второй ресторан 10 × 500. Все без задачи. */
  async function day() {
    const toWarehouse = await buy(w.ctx.purchaser, w.loc.warehouse, w.products.rice, 50, 1000);
    const sheet = data(await getBlindSheet(w.ctx.warehouse, { documentId: toWarehouse }));
    data(await confirmReceipt(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: toWarehouse, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 48 })) }));
    await buy(w.ctx.purchaser, w.loc.rest1, w.products.rice, 30, 1400, true);
    await buy(w.ctx.purchaser2, w.loc.rest2, w.products.water, 10, 500);
  }
  const shape = (rows: Record<string, unknown>[]) => rows.map((r) => [r.purchaser, r.purchaseCount, r.sum, r.noReceiptPct, r.withoutTask,
    r.discrepancyCount, r.shortageValue, r.priceGrowthAlerts].join(' | '));

  it('строка на закупщика: закупок, сумма, доля без чека, без задачи, расхождений, минус, тревог роста цены; итоги', async () => {
    await day();
    const page = await report('purchasers');
    expect(shape(page.rows)).toEqual(['Закупщик 1 | 2 | 92000 | 50 | 2 | 1 | 2000 | 1', 'Закупщик 2 | 1 | 5000 | 0 | 1 | 0 | 0 | 0']);
    expect(page.totals).toEqual({ sum: 97000, shortageValue: 2000 });
  });

  it('фильтр «Сотрудник»; вне периода — пусто', async () => {
    await day();
    expect(shape((await report('purchasers', { person: w.ctx.purchaser2.actor.userId })).rows)).toEqual(['Закупщик 2 | 1 | 5000 | 0 | 1 | 0 | 0 | 0']);
    expect((await report('purchasers', { period: { from: '2026-12-04', to: '2026-12-04' } })).rows).toEqual([]);
  });
});
