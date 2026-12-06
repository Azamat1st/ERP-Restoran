import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { documents, minStock, stockMovements, suppliers } from '@/db/schema';
import { createProduct } from '@/domain/catalog';
import { clock } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { REPORT_IDS, REPORTS, runReport, type ReportDefinition } from './index';

let w: World;
let seq = 0;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const rowsOf = (r: Awaited<ReturnType<typeof runReport>>) => (r.ok ? r.data.rows : []);

/** Фикстура движения: команд-источников ещё нет, поэтому документ и движение кладутся прямо в базу. */
async function move(locationId: Id, productId: Id, qtyDelta: number, piecesDelta = 0) {
  seq += 1;
  const db = getDb();
  const [doc] = await db.insert(documents).values({
    type: 'inventory', kind: 'opening', number: 9000 + seq, status: 'finished', locationId, authorUserId: w.ctx.admin.actor.userId,
    sessionId: w.ctx.admin.actor.sessionId, idempotencyKey: `fixture-${seq}`, createdAt: clock.now(),
  }).returning();
  await db.insert(stockMovements).values({ documentId: doc.id, revision: 1, locationId, productId, qtyDelta, piecesDelta, at: clock.now() });
}

const SPEC_IDS = ['journal', 'balances', 'received', 'pluses_minuses', 'purchases', 'price_history', 'purchasers', 'receipts',
  'discrepancies', 'transfers', 'requests', 'write_offs_returns', 'issues_output', 'inventories', 'alerts', 'suggestions', 'users',
  'workers', 'locations', 'products', 'suppliers', 'min_stock', 'my_history', 'my_purchases', 'my_requests',
  // второй круг (M.3.11, С10): заготовки определений до тасков-владельцев
  'daily_reports', 'cash_book', 'cash_transfers', 'point_cash', 'money_flow', 'pnl', 'incomes', 'expenses', 'rent',
  'supplier_debts', 'inter_entity_debts', 'payment_requests', 'advances', 'bank_lines', 'card_reconciliation',
  'founder_payouts', 'cash_discrepancies', 'payroll_fot', 'payroll_payouts', 'official_pay_register', 'employee_debts',
  'locations_compare', 'location_daily', 'supplier_receipts', 'cutting', 'market_revisions', 'period_summary', 'production', 'payroll_taxes', 'customer_debts'];

function lookup(messages: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), messages);
}

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});

describe('REPORTS — определения §12', () => {
  it('все отчёты §12 и заготовки второго круга; названия, колонки и фильтры подписаны в ru и uz', () => {
    expect([...REPORT_IDS].sort()).toEqual([...SPEC_IDS].sort());
    expect(Object.keys(REPORTS).sort()).toEqual([...SPEC_IDS].sort());
    for (const locale of ['ru', 'uz']) {
      const messages = { reports: JSON.parse(readFileSync(path.join(process.cwd(), 'messages', locale, 'reports.json'), 'utf8')) };
      for (const def of Object.values(REPORTS)) {
        const keys = [def.titleKey, ...def.columns.map((c) => c.labelKey), ...def.filters.map((f) => f.labelKey)];
        for (const key of keys) expect(typeof lookup(messages, key), `${locale}: ${key}`).toBe('string');
      }
    }
  });

  it('отчёт, чей запрос ещё не написан, отвечает NOT_FOUND', async () => {
    // После таска 11 у всех 25 отчётов есть запрос — отчёт без запроса подставляется на время теста.
    const original = REPORTS.journal;
    (REPORTS as Record<string, ReportDefinition>).journal = { ...original, query: undefined };
    try {
      expect(code(await runReport(w.ctx.admin, { reportId: 'journal', filters: {} }))).toBe('NOT_FOUND');
    } finally {
      (REPORTS as Record<string, ReportDefinition>).journal = original;
    }
  });

  it('нет доступа → FORBIDDEN', async () => {
    expect(code(await runReport(w.ctx.purchaser, { reportId: 'users', filters: {} }))).toBe('FORBIDDEN');
    expect(code(await runReport(w.ctx.rest1, { reportId: 'balances', filters: {} }))).toBe('FORBIDDEN');
    expect(code(await runReport(w.ctx.warehouse, { reportId: 'min_stock', filters: {} }))).toBe('FORBIDDEN');
  });
});

describe('runReport — справочники', () => {
  it('users: по умолчанию все точки, фильтр «Точка» сужает', async () => {
    const all = await runReport(w.ctx.admin, { reportId: 'users', filters: {} });
    expect(rowsOf(all)).toHaveLength(14);
    expect(all.ok && all.data.totals).toBeNull();
    const rest1 = rowsOf(await runReport(w.ctx.admin, { reportId: 'users', filters: { location: w.loc.rest1 } }));
    expect(rest1).toHaveLength(1);
    expect(rest1[0]).toMatchObject({ login: 'rest1', role: 'point_manager', location: 'Ресторан 1', active: true });
  });

  it('страница — 50 строк с курсором; limit больше 200 — VALIDATION', async () => {
    await getDb().insert(suppliers).values(Array.from({ length: 70 }, (_, i) => ({
      name: `Поставщик ${String(i).padStart(2, '0')}`, nameNorm: `поставщик ${String(i).padStart(2, '0')}`, createdAt: clock.now(),
    })));
    const first = await runReport(w.ctx.admin, { reportId: 'suppliers', filters: {} });
    expect(rowsOf(first)).toHaveLength(50);
    const cursor = first.ok ? first.data.nextCursor : null;
    expect(cursor).not.toBeNull();
    const second = await runReport(w.ctx.admin, { reportId: 'suppliers', filters: {}, page: { cursor } });
    expect(rowsOf(second)).toHaveLength(23);
    expect(second.ok && second.data.nextCursor).toBeNull();
    const seen = new Set([...rowsOf(first), ...rowsOf(second)].map((r) => r.id));
    expect(seen.size).toBe(73);
    expect(code(await runReport(w.ctx.admin, { reportId: 'suppliers', filters: {}, page: { limit: 201 } }))).toBe('VALIDATION');
  });

  it('products: фильтр «Проверить» — только добавленные закупщиком', async () => {
    const quick = await createProduct(w.ctx.purchaser, { idempotencyKey: 'q1', name: 'Кинза', group: null, baseUnit: 'kg', packUnits: [],
      isMeat: false, hasPieces: false, supplyLocationId: null });
    expect(quick.ok).toBe(true);
    const review = rowsOf(await runReport(w.ctx.admin, { reportId: 'products', filters: { review: true } }));
    expect(review.map((r) => r.name)).toEqual(['Кинза']);
    expect(rowsOf(await runReport(w.ctx.admin, { reportId: 'products', filters: {} }))).toHaveLength(6);
  });

  it('locations и workers', async () => {
    const locs = rowsOf(await runReport(w.ctx.admin, { reportId: 'locations', filters: {} }));
    expect(locs).toHaveLength(5);
    expect(locs.find((r) => r.name === 'Цех')).toMatchObject({ type: 'cex', cexKind: 'meat', tracksStock: true, active: true });
    expect(locs.find((r) => r.name === 'Ресторан 1')).toMatchObject({ type: 'restaurant', cexKind: null });
    expect(rowsOf(await runReport(w.ctx.admin, { reportId: 'workers', filters: { location: w.loc.cex } }))).toHaveLength(3);
  });
});

describe('runReport — остатки', () => {
  beforeEach(async () => {
    await move(w.loc.warehouse, w.products.rice, 10);
    await move(w.loc.warehouse, w.products.rice, -3);
    await move(w.loc.cex, w.products.water, -2);
    await getDb().insert(minStock).values([
      { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 10 },
      { productId: w.products.milk, locationId: w.loc.warehouse, minQty: 5 },
    ]);
  });

  it('balances: остаток = сумма движений, «ниже минимума», минус помечен', async () => {
    const rows = rowsOf(await runReport(w.ctx.admin, { reportId: 'balances', filters: {} }));
    const find = (loc: string, product: Id) => rows.find((r) => r.locationId === loc && r.productId === product);
    expect(find(w.loc.warehouse, w.products.rice)).toMatchObject({ qty: 7, minQty: 10, belowMin: true, negative: false, unit: 'kg' });
    expect(find(w.loc.cex, w.products.water)).toMatchObject({ qty: -2, minQty: null, belowMin: false, negative: true });
    expect(find(w.loc.warehouse, w.products.milk)).toMatchObject({ qty: 0, minQty: 5, belowMin: true });
    expect(rows).toHaveLength(3);
  });

  it('область: приёмщик видит только свою точку, даже если просит чужую; закупщик — склады и цеха', async () => {
    const own = rowsOf(await runReport(w.ctx.warehouse, { reportId: 'balances', filters: { location: w.loc.cex } }));
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.locationId === w.loc.warehouse)).toBe(true);
    const purchaser = rowsOf(await runReport(w.ctx.purchaser, { reportId: 'balances', filters: {} }));
    expect(new Set(purchaser.map((r) => r.locationId))).toEqual(new Set([w.loc.warehouse, w.loc.cex]));
  });

  it('min_stock: минимум, остаток сейчас, ниже минимума; фильтр «Товар»', async () => {
    const rows = rowsOf(await runReport(w.ctx.purchaser, { reportId: 'min_stock', filters: { product: w.products.rice } }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ product: expect.any(String), location: 'Склад', minQty: 10, current: 7, belowMin: true });
  });
});
