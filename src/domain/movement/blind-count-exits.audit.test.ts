// АУДИТ (boundary): «Слепой подсчёт» — учёт точки скрыт от не-админа, пока идёт инвентаризация (`isBookHidden`, CLAUDE.md:
// «Новое место, показывающее учёт точки, обязано звать его же»). Тесты утверждают ПРАВИЛЬНОЕ поведение и сейчас красные.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { setMinStock } from '@/domain/catalog';
import { createDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { startInventory } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const BOOK = 10;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const key = () => randomUUID();
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });

async function stock(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  await stock(w.loc.warehouse, w.products.rice, BOOK);
});

describe('АУДИТ boundary: учёт во время подсчёта не восстанавливается из других выходов', () => {
  it('BOUNDARY-1: «Товар за день» (location_daily) за период «с начала времён» не отдаёт считающему приёмщику числа, из которых складывается учёт', async () => {
    data(await startInventory(w.ctx.warehouse, { idempotencyKey: key() }));
    const QTY = ['beginQty', 'receivedQty', 'outputQty', 'shippedQty', 'writtenOffQty', 'otherQty', 'endQty'] as const;
    const riceQty = async (ctx: Ctx) => {
      const filters = { period: { from: '2000-01-01', to: '2026-12-05' }, location: w.loc.warehouse };
      const rows = data(await runReport(ctx, { reportId: 'location_daily', filters })).rows.filter((r) => r.id === `${w.loc.warehouse}:${w.products.rice}`);
      expect(rows).toHaveLength(1);
      return Object.fromEntries(QTY.map((k) => [k, rows[0]![k]]));
    };
    // Контроль: учредителю — учёт как есть (10 кг выпущено, на конец 10).
    expect(await riceQty(w.ctx.admin)).toEqual({ beginQty: 0, receivedQty: 0, outputQty: BOOK, shippedQty: 0, writtenOffQty: 0, otherQty: 0, endQty: BOOK });
    // Считающему — товар без количеств: скрыты не только «на начало / на конец», но и слагаемые, ведь
    // пришло + выпущено − отгружено − списано + прочее за период «с начала времён» и есть остаток по учёту.
    expect(await riceQty(w.ctx.warehouse)).toEqual(Object.fromEntries(QTY.map((k) => [k, null])));
  });

  it('BOUNDARY-2: отчёт «Минимальные остатки» (min_stock) не показывает закупщику «сейчас» по точке, где идёт подсчёт', async () => {
    data(await setMinStock(w.ctx.admin, { locationId: w.loc.warehouse, productId: w.products.rice, minQty: 3 }));
    data(await startInventory(w.ctx.warehouse, { idempotencyKey: key() }));
    const cellOf = async (ctx: Ctx, reportId: 'min_stock' | 'balances', column: 'current' | 'belowMin' | 'qty') => {
      const rows = data(await runReport(ctx, { reportId, filters: {} })).rows.filter((r) => r.locationId === w.loc.warehouse && r.productId === w.products.rice);
      expect(rows).toHaveLength(1);
      return rows[0]![column] ?? null;
    };
    // Контроль: «Остатки» (balances) закупщику ячейку учёта гасят, учредителю — показывают.
    expect({ purchaser: await cellOf(w.ctx.purchaser, 'balances', 'qty'), admin: await cellOf(w.ctx.admin, 'balances', 'qty') }).toEqual({ purchaser: null, admin: BOOK });
    // «Минимальные остатки» тому же закупщику отдают то же число как есть (учредителю — можно).
    expect({ purchaser: await cellOf(w.ctx.purchaser, 'min_stock', 'current'), admin: await cellOf(w.ctx.admin, 'min_stock', 'current') }).toEqual({ purchaser: null, admin: BOOK });
    // «Ниже минимума» сужает учёт (меньше 3 или нет) — тоже пусто.
    expect({ purchaser: await cellOf(w.ctx.purchaser, 'min_stock', 'belowMin'), admin: await cellOf(w.ctx.admin, 'min_stock', 'belowMin') }).toEqual({ purchaser: null, admin: false });
  });
});
