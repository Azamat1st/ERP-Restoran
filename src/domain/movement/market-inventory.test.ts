import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { discrepancies } from '@/db/schema';
import { listAlerts } from '@/domain/alerts';
import { MIN_STOCK_LOCATION_TYPES, setMinStock, STOCK_LOCATION_TYPES } from '@/domain/catalog';
import { submitDayTotal } from '@/domain/cash';
import { createDocument, getBalance, getBalances, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport } from '@/domain/reports';
import { summarizePlusesMinuses } from '@/domain/reports/plusesMinuses';
import { makeWorld, resetDb, type World } from '@/testkit';
import { finishInventory, getPointStock, saveInventoryCounts, startInventory } from './index';

// Маркет — точка с остатком и ревизия (R13–R16, R75i; часть A2B, решения 1–3): первая ревизия — «Начальные остатки»,
// следующие — «продано и потеряно» без расхождения и тревоги; отчёт «Ревизии Маркета» ставит разницу рядом с выручкой.
let w: World;
type R = { ok: boolean; error?: { code: string; fields?: Record<string, string> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const at = (iso: string) => w.setNow(new Date(iso));

async function move(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
}

async function purchased(productId: Id, qty: number, pricePerUnit: number) {
  await withTx((tx) => createDocument(tx, w.ctx.purchaser, { type: 'purchase', kind: 'self', status: 'in_transit', locationId: w.loc.warehouse,
    toLocationId: w.loc.warehouse, supplierId: w.suppliers.dairy, lines: [{ productId, qty, pricePerUnit }], idempotencyKey: randomUUID() }));
}

/** Ревизия целиком: начать → посчитать → завершить. */
async function revise(c: Ctx, counts: { productId: Id; qty: number }[]) {
  const sheet = data(await startInventory(c, { idempotencyKey: randomUUID() }));
  data(await saveInventoryCounts(c, { inventoryId: sheet.inventoryId, counts }));
  return { sheet, result: data(await finishInventory(c, { inventoryId: sheet.inventoryId, blanks: 'keep_book' })) };
}

const marketBalance = (productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId: w.loc.market, productId })).qty);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  at('2026-12-01T15:00:00Z');
});

describe('Маркет — точка с остатком', () => {
  it('остаток Маркета видят его управляющий и закупщик, ресторан — FORBIDDEN; минимумы — только склад и цех', async () => {
    expect(STOCK_LOCATION_TYPES).toContain('market');
    expect([...MIN_STOCK_LOCATION_TYPES]).toEqual(['warehouse', 'cex']);
    await move(w.loc.market, w.products.rice, 5);
    expect(data(await getBalances(w.ctx.market, { locationId: w.loc.market })).find((r) => r.productId === w.products.rice)?.qty).toBe(5);
    expect(code(await getBalances(w.ctx.purchaser, { locationId: w.loc.market }))).toBe('OK');
    expect(code(await getBalances(w.ctx.rest1, { locationId: w.loc.market }))).toBe('FORBIDDEN');
    const min = await setMinStock(w.ctx.purchaser, { productId: w.products.rice, locationId: w.loc.market, minQty: 3 });
    expect(min.ok ? null : min.error.fields?.locationId).toBe('catalog.minStock.locationType');
  });
});

describe('ревизия Маркета', () => {
  it('управляющий Маркета проводит, ресторан, закупщик и админ без точки — FORBIDDEN', async () => {
    for (const c of [w.ctx.rest1, w.ctx.purchaser, w.ctx.admin, asAdmin(w.loc.rest1)]) {
      expect(code(await startInventory(c, { idempotencyKey: randomUUID() }))).toBe('FORBIDDEN');
    }
    expect(code(await startInventory(w.ctx.market, { idempotencyKey: randomUUID() }))).toBe('OK');
  });

  it('первая — «Начальные остатки» даже при движениях; следующая — «продано и потеряно» без расхождения, тревоги и минуса вне допуска', async () => {
    await purchased(w.products.rice, 10, 15_000);
    await move(w.loc.market, w.products.rice, 80);
    const first = await revise(w.ctx.market, [{ productId: w.products.rice, qty: 50 }, { productId: w.products.water, qty: 10 }]);
    expect(first.sheet.kind).toBe('opening');
    expect(first.result).toMatchObject({ kind: 'opening', goneValue: null });
    at('2026-12-04T15:00:00Z');
    const second = await revise(w.ctx.market, [{ productId: w.products.rice, qty: 40 }, { productId: w.products.water, qty: 12 }]);
    expect(second.sheet.kind).toBe('shelf_count');
    // Управляющий видит «ушло» и «больше учёта» без денег.
    expect(second.result).toMatchObject({ kind: 'shelf_count', goneValue: null, surplusValue: null, shortageValue: null });
    expect(second.result.lines.map((l) => [l.diff, l.value])).toEqual(expect.arrayContaining([[-10, null], [2, null]]));
    expect(await marketBalance(w.products.rice)).toBe(40);
    expect(await getDb().select().from(discrepancies).where(eq(discrepancies.inventoryId, second.sheet.inventoryId))).toHaveLength(0);
    expect(data(await listAlerts(w.ctx.admin, { type: ['inventory_shortage'] })).items).toHaveLength(0);
    const pm = await summarizePlusesMinuses(w.ctx.admin, { from: '2026-12-01', to: '2026-12-31' });
    expect(pm.byLocation.find((l) => l.locationId === w.loc.market)?.minusOutOfTolerance ?? 0).toBe(0);
  });

  it('во время ревизии учёт Маркета скрыт от управляющего (isBookHidden), админ видит цифры', async () => {
    await move(w.loc.market, w.products.rice, 7);
    data(await startInventory(w.ctx.market, { idempotencyKey: randomUUID() }));
    expect(data(await getPointStock(w.ctx.market, { locationId: w.loc.market })).blind).toBe(true);
    expect(data(await getPointStock(asAdmin(w.loc.market), { locationId: w.loc.market })).blind).toBe(false);
  });
});

describe('отчёт «Ревизии Маркета»', () => {
  it('период между ревизиями, выручка итогов дня, дни без отчёта; управляющему FORBIDDEN, чужая точка — ноль строк', async () => {
    await purchased(w.products.rice, 10, 15_000);
    await move(w.loc.market, w.products.rice, 50);
    await revise(w.ctx.market, [{ productId: w.products.rice, qty: 50 }, { productId: w.products.water, qty: 10 }]);
    for (const [day, cash] of [['2026-12-01', 500_00], ['2026-12-02', 1_000_00], ['2026-12-03', 2_000_00]] as const) {
      at(`${day}T16:00:00Z`);
      data(await submitDayTotal(w.ctx.market, { idempotencyKey: randomUUID(), locationId: w.loc.market, businessDate: day, cash }));
    }
    at('2026-12-04T15:00:00Z');
    const { result } = await revise(asAdmin(w.loc.market), [{ productId: w.products.rice, qty: 40 }, { productId: w.products.water, qty: 12 }]);
    expect(result).toMatchObject({ kind: 'shelf_count', goneValue: 150_000 });
    const filters = { period: { from: '2026-12-01', to: '2026-12-31' } };
    const report = data(await runReport(w.ctx.chief, { reportId: 'market_revisions', filters }));
    // Выручка 12-01 — день первой ревизии, в период не входит; 12-04 без отчёта.
    expect(report.rows).toEqual([expect.objectContaining({ location: 'Маркет', periodFrom: '2026-12-02', periodTo: '2026-12-04',
      goneValue: 150_000, surplusValue: 0, soldValue: 150_000, noPriceCount: 1, revenue: 300_000, revenuePct: 200, daysNoReport: 1 })]);
    expect(report.totals).toMatchObject({ goneValue: 150_000, soldValue: 150_000, revenue: 300_000 });
    expect(code(await runReport(w.ctx.market, { reportId: 'market_revisions', filters }))).toBe('FORBIDDEN');
    expect(data(await runReport(w.ctx.admin, { reportId: 'market_revisions', filters: { ...filters, location: w.loc.rest1 } })).rows).toHaveLength(0);
  });

  it('две ревизии в один день: период второй показан этим днём, а не «с завтра по сегодня»; выручка и дни без отчёта — один раз', async () => {
    await purchased(w.products.rice, 10, 15_000);
    await move(w.loc.market, w.products.rice, 50);
    await revise(w.ctx.market, [{ productId: w.products.rice, qty: 50 }]);
    at('2026-12-07T16:00:00Z');
    data(await submitDayTotal(w.ctx.market, { idempotencyKey: randomUUID(), locationId: w.loc.market, businessDate: '2026-12-07', cash: 700_00 }));
    at('2026-12-07T17:00:00Z');
    const first = (await revise(asAdmin(w.loc.market), [{ productId: w.products.rice, qty: 45 }])).sheet.inventoryId;
    at('2026-12-07T18:00:00Z');
    const second = (await revise(asAdmin(w.loc.market), [{ productId: w.products.rice, qty: 44 }])).sheet.inventoryId;
    // 08.12 без отчёта дня: день без отчёта считает только первая ревизия этого дня.
    at('2026-12-08T10:00:00Z');
    const third = (await revise(asAdmin(w.loc.market), [{ productId: w.products.rice, qty: 44 }])).sheet.inventoryId;
    at('2026-12-08T11:00:00Z');
    const fourth = (await revise(asAdmin(w.loc.market), [{ productId: w.products.rice, qty: 44 }])).sheet.inventoryId;
    const report = data(await runReport(w.ctx.chief, { reportId: 'market_revisions', filters: { period: { from: '2026-12-07', to: '2026-12-08' } } }));
    const row = (id: Id) => report.rows.find((r) => r.documentId === id);
    // Первая: 02.12–07.12, выручка 07.12, без отчёта 02–06.12. Вторая — после первой в тот же день: дней между ними нет.
    expect(row(first)).toMatchObject({ periodFrom: '2026-12-02', periodTo: '2026-12-07', goneValue: 75_000, revenue: 700_00, daysNoReport: 5 });
    expect(row(second)).toMatchObject({ periodFrom: '2026-12-07', periodTo: '2026-12-07', goneValue: 15_000, revenue: 0, revenuePct: null, daysNoReport: 0 });
    expect(row(third)).toMatchObject({ periodFrom: '2026-12-08', periodTo: '2026-12-08', revenue: 0, daysNoReport: 1 });
    expect(row(fourth)).toMatchObject({ periodFrom: '2026-12-08', periodTo: '2026-12-08', revenue: 0, daysNoReport: 0 });
    expect(report.totals).toMatchObject({ revenue: 700_00 });
  });

  it('ревью 04: излишек с ценой — итог ревизии «ушло» без излишка, отчёт «продано и потеряно» = ушло − больше', async () => {
    await purchased(w.products.rice, 10, 15_000);
    await purchased(w.products.water, 10, 8_000);
    await move(w.loc.market, w.products.rice, 50);
    await move(w.loc.market, w.products.water, 10);
    await revise(w.ctx.market, [{ productId: w.products.rice, qty: 50 }, { productId: w.products.water, qty: 10 }]);
    at('2026-12-04T15:00:00Z');
    // Рис: 50 → 40, ушло 10 × 150,00 = 1 500,00; вода: 10 → 12, больше на 2 × 80,00 = 160,00.
    const { result } = await revise(asAdmin(w.loc.market), [{ productId: w.products.rice, qty: 40 }, { productId: w.products.water, qty: 12 }]);
    expect(result).toMatchObject({ goneValue: 150_000, surplusValue: 16_000 });
    const report = data(await runReport(w.ctx.admin, { reportId: 'market_revisions', filters: { period: { from: '2026-12-01', to: '2026-12-31' } } }));
    expect(report.rows).toEqual([expect.objectContaining({ goneValue: 150_000, surplusValue: 16_000, soldValue: 134_000, noPriceCount: 0 })]);
  });
});
