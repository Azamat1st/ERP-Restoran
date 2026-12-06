// «Плюсы и минусы» (§12 «откуда берутся», история 88, D10): источники по типу точки, исключения, деньги списаний и возвратов по цене оценки (§9).
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, postMovements } from '@/domain/ledger';
import { cancelInventory, finishInventory, returnToSupplier, saveInventoryCounts, ship, startInventory, writeOff } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World, deactivateRestWorker } from '@/testkit';
import { runReport } from './index';
import { loadMessages } from '@/i18n/messages';
import { pluses_minuses } from './defs/pluses_minuses';
import { PM_SOURCES, summarizePlusesMinuses } from './plusesMinuses';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const DAY = { from: '2026-12-05', to: '2026-12-05' };
const at = T0.toISOString();
const key = () => randomUUID();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
/** Цена оценки риса, посчитанная вручную: закупки за 30 дней 50 кг × 1 000 и 30 кг × 1 400 → 92 000 / 80 = 1 150. */
const VALUATION = 1150;

async function buyRice(toLocationId: Id, qty: number, pricePerUnit: number): Promise<Id> {
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId,
    invoiceNumber: null, noReceipt: false, receiptTotal: qty * pricePerUnit, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty, unit: null, pricePerUnit, priceConfirmed: true }], clientCreatedAt: at,
    photos: [{ fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' as const }] })).documentId;
}
async function receive(ctx: Ctx, documentId: Id, qty: number) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  data(await confirmReceipt(ctx, { idempotencyKey: key(), documentId, photoIds: [], clientCreatedAt: at,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })) }));
}
async function inventory(ctx: Ctx, qty: number): Promise<Id> {
  const { inventoryId } = data(await startInventory(ctx, { idempotencyKey: key() }));
  data(await saveInventoryCounts(ctx, { inventoryId, counts: [{ productId: w.products.rice, qty }] }));
  data(await finishInventory(ctx, { inventoryId, blanks: 'block' }));
  return inventoryId;
}
async function spoil(ctx: Ctx, qty: number) {
  data(await writeOff(ctx, { idempotencyKey: key(), lines: [{ productId: w.products.rice, qty }], reasonCode: 'spoiled', reasonText: null,
    photoIds: [await fakePhoto(ctx, { purpose: 'damage' })], overdraftConfirmed: true, clientCreatedAt: at }));
}
const returnToWarehouse = async (ctx: Ctx, qty: number) => data(await ship(ctx, { idempotencyKey: key(), kind: 'return', requestId: null,
  toLocationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty }], reasonCode: 'excess', reasonText: null, photoIds: [],
  carrier: { text: 'водитель точки' }, overdraftConfirmed: true, clientCreatedAt: at }));
const returnPurchase = async (ctx: Ctx, purchaseDocumentId: Id, qty: number) => data(await returnToSupplier(ctx, { idempotencyKey: key(),
  supplierId: w.suppliers.dairy, purchaseDocumentId, lines: [{ productId: w.products.rice, qty }], reasonCode: 'defect', reasonText: null,
  photoIds: [await fakePhoto(ctx, { purpose: 'damage' })], overdraftConfirmed: true, clientCreatedAt: at }));
/** Возврат поставщику от ресторана: домен пока даёт его только складу и цеху (STOCK_POINTS_OWN), §12 его считает — пишем в журнал напрямую. */
const restaurantSupplierReturn = (qty: number) => withTx(async (tx) => {
  const doc = await createDocument(tx, w.ctx.rest1, { type: 'supplier_return', kind: null, status: 'posted', locationId: w.loc.rest1,
    fromLocationId: w.loc.rest1, supplierId: w.suppliers.dairy, lines: [{ productId: w.products.rice, qty }], idempotencyKey: key(), clientCreatedAt: at });
  await postMovements(tx, { documentId: doc.id });
});

const report = async (filters: Record<string, unknown> = {}) =>
  data(await runReport(w.ctx.admin, { reportId: 'pluses_minuses', filters: { period: DAY, ...filters } }));
const pointOf = (id: unknown) => Object.entries(w.loc).find(([, v]) => v === id)?.[0];
const shape = (rows: Record<string, unknown>[]) => rows.map((r) => `${pointOf(r.locationId)} ${r.source} ${r.diff} ${r.value}`).sort();

/** Сеть за день: по каждому типу точки — каждый источник и каждое исключение. */
async function networkDay() {
  await inventory(w.ctx.cex, 5);                                     // цех без движений: «Начальные остатки» — не входят
  const whPurchase = await buyRice(w.loc.warehouse, 50, 1000);
  await receive(w.ctx.warehouse, whPurchase, 48);                    // склад: приёмка −2 × 1 000 (цена строки)
  const restPurchase = await buyRice(w.loc.rest1, 30, 1400);
  await receive(asAdmin(w.loc.rest1), restPurchase, 31);             // ресторан: приёмка +1 × 1 400, выполнил админ → «не вслепую»
  await spoil(w.ctx.warehouse, 2);                                   // склад: списание −2 по цене оценки; на складе 46
  await inventory(w.ctx.warehouse, 47);                              // склад: обычная +1 по цене оценки, «излишек принят»
  const cancelled = await inventory(w.ctx.warehouse, 45);            // склад: −2, затем отменена → superseded, не входит
  data(await cancelInventory(w.ctx.admin, { inventoryId: cancelled, reason: 'пересчитали не тот стеллаж' }));
  await returnPurchase(w.ctx.warehouse, whPurchase, 1);              // склад: возврат поставщику — у склада не источник
  await spoil(w.ctx.cex, 1);                                         // цех: списание −1
  await spoil(w.ctx.rest1, 1);                                       // ресторан: списание −1
  await returnToWarehouse(w.ctx.rest1, 4);                           // ресторан: возврат на склад −4
  await restaurantSupplierReturn(1);                                 // ресторан: возврат поставщику −1
  await returnToWarehouse(w.ctx.market, 1);                          // Маркет: возврат на склад −1
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
});

describe('pluses_minuses — источники по типу точки (§12)', () => {
  it('склад и цех: приёмка ±, обычная инвентаризация ±, списания −; ресторан и Маркет: приёмка ±, списания −, возвраты −', async () => {
    await networkDay();
    const page = await report();
    expect(shape(page.rows)).toEqual([
      `cex write_off -1 ${-VALUATION}`,
      `market return -1 ${-VALUATION}`,
      'rest1 receipt 1 1400',
      `rest1 return -1 ${-VALUATION}`,
      `rest1 return -4 ${-4 * VALUATION}`,
      `rest1 write_off -1 ${-VALUATION}`,
      'warehouse inventory 1 1150',
      'warehouse receipt -2 -2000',
      `warehouse write_off -2 ${-2 * VALUATION}`,
    ].sort());
    const rest1Receipt = page.rows.find((r) => pointOf(r.locationId) === 'rest1' && r.source === 'receipt')!;
    const whReceipt = page.rows.find((r) => pointOf(r.locationId) === 'warehouse' && r.source === 'receipt')!;
    expect([rest1Receipt.notBlind, whReceipt.notBlind]).toEqual(['true', 'false']);
    expect(page.rows.find((r) => r.source === 'inventory')).toMatchObject({ resolution: 'surplus_accepted', plus: 1150, minus: 0 });
    expect(page.totals).toEqual({ plus: 2550, minus: 13500, value: -10950 });
  });

  it('итоги по точке, фильтры «Источник», «Решение», «Товар»', async () => {
    await networkDay();
    expect((await report({ location: w.loc.warehouse })).totals).toEqual({ plus: 1150, minus: 4300, value: -3150 });
    expect(shape((await report({ source: 'return' })).rows)).toEqual([
      `market return -1 ${-VALUATION}`, `rest1 return -1 ${-VALUATION}`, `rest1 return -4 ${-4 * VALUATION}`]);
    expect(shape((await report({ resolution: 'surplus_accepted' })).rows)).toEqual(['warehouse inventory 1 1150']);
    expect((await report({ product: w.products.water })).rows).toEqual([]);
  });

  it('панель: «Списано ₽» — только списания, всего и по точке', async () => {
    await networkDay();
    const s = await summarizePlusesMinuses(w.ctx.admin, DAY);
    expect(s.total).toEqual({ plus: 2550, minus: 13500, writtenOff: 4 * VALUATION });
    const writtenOff = Object.fromEntries(s.byLocation.map((l) => [pointOf(l.locationId), l.writtenOff]));
    expect(writtenOff).toEqual({ warehouse: 2 * VALUATION, cex: VALUATION, rest1: VALUATION, market: 0 });
  });

  it('панель: «минус вне допуска» — приёмка вне допуска и недостача инвентаризации; списания и возвраты точку не красят', async () => {
    await networkDay();
    await inventory(w.ctx.warehouse, 45);                            // склад: на остатке 46 → недостача −1 по цене оценки
    const s = await summarizePlusesMinuses(w.ctx.admin, DAY);
    const red = Object.fromEntries(s.byLocation.map((l) => [pointOf(l.locationId), l.minusOutOfTolerance]));
    // склад: приёмка 50 → 48 (4% > допуска 1%) −2 000 и инвентаризация −1 150; цех — только списание; ресторан и Маркет — списание и возвраты.
    expect(red).toEqual({ warehouse: 2000 + VALUATION, cex: 0, rest1: 0, market: 0 });
    expect(s.byLocation.find((l) => pointOf(l.locationId) === 'cex')?.writtenOff).toBe(VALUATION);
  });
});

// Найдено сборкой (таск 21): колонка и фильтр «Источник» показывали MISSING_MESSAGE — подписи журнала (`reports.source`) не знают источников плюсов и минусов.
describe('«Плюсы и минусы»: подписи источников', () => {
  it('колонка и фильтр source берут подпись из reports.pmSource, у каждого значения PM_SOURCES она есть в ru и uz', async () => {
    const column = pluses_minuses.columns.find((c) => c.id === 'source');
    const filterDef = pluses_minuses.filters.find((f) => f.id === 'source');
    expect(column?.enumKey).toBe('reports.pmSource');
    expect(filterDef?.enumKey).toBe('reports.pmSource');
    for (const locale of ['ru', 'uz'] as const) {
      const labels = ((await loadMessages(locale)).reports as Record<string, Record<string, unknown>>).pmSource ?? {};
      for (const source of PM_SOURCES) expect(typeof labels[source] === 'string' && labels[source] !== '', `${locale}: reports.pmSource.${source}`).toBe(true);
    }
  });
});
