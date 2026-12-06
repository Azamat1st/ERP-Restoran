// D10: пока на точке идёт подсчёт инвентаризации, её работники нигде не видят учёт — лист сборки, отчёт «Остатки», ответ о перерасходе.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { createRequest, finishInventory, getPickList, getPointStock, saveInventoryCounts, ship, startInventory, writeOff, type ShipInput } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
type Refusal = { ok: boolean; error?: { code: string; messageKey?: string; meta?: Record<string, unknown> } };
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const key = () => randomUUID();
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });

/** Приход на точку выпуском — так в тестах появляется остаток. */
async function stock(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}

/** Подсчёт склада начат приёмщиком; finish — рис посчитан как 9, остальное «оставить учёт». */
async function countWarehouse() {
  const { inventoryId } = data(await startInventory(w.ctx.warehouse, { idempotencyKey: key() }));
  return async () => {
    data(await saveInventoryCounts(w.ctx.warehouse, { inventoryId, counts: [{ productId: w.products.rice, qty: 9 }] }));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'keep_book' }));
  };
}

/** Любое число в строке ответа — утечка учёта. */
const numbersIn = (lines: unknown) => (lines as Record<string, unknown>[]).flatMap((l) => Object.values(l).filter((v) => typeof v === 'number'));
const overdraftOf = (r: Refusal) => ({ code: r.ok ? 'OK' : r.error!.code, messageKey: r.error?.messageKey, lines: r.error?.meta?.overdraft });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  await stock(w.loc.warehouse, w.products.rice, 10);
});

describe('D10: учёт скрыт от работников точки на время подсчёта', () => {
  it('лист сборки: у приёмщика считающего склада bookBalance = null; админ видит учёт; после завершения — снова цифры', async () => {
    const { requestId } = data(await createRequest(w.ctx.rest1, { idempotencyKey: key(), lines: [{ productId: w.products.rice, qty: 3 }],
      urgent: false, urgentReason: null, note: null }));
    const books = async (c: Ctx) => data(await getPickList(c, { requestId })).lines.map((l) => l.bookBalance);
    expect(await books(w.ctx.warehouse)).toEqual([10]);

    const finish = await countWarehouse();
    expect(await books(w.ctx.warehouse)).toEqual([null]);
    expect(await books(asAdmin(w.loc.warehouse))).toEqual([10]);

    await finish();
    expect(await books(w.ctx.warehouse)).toEqual([9]);
  });

  it('отчёт «Остатки»: приёмщику считающей точки и закупщику — строки без количеств; админу — с цифрами; после завершения — снова цифры', async () => {
    const rice = async (c: Ctx) => data(await runReport(c, { reportId: 'balances', filters: {} })).rows
      .find((r) => r.locationId === w.loc.warehouse && r.productId === w.products.rice);
    expect(await rice(w.ctx.warehouse)).toMatchObject({ qty: 10 });

    const finish = await countWarehouse();
    const blind = await rice(w.ctx.warehouse);
    expect(blind).toMatchObject({ product: expect.any(String), unit: 'kg', qty: null, pieces: null, minQty: null, belowMin: null, negative: null });
    expect(await rice(w.ctx.admin)).toMatchObject({ qty: 10 });
    expect(await rice(w.ctx.purchaser)).toMatchObject({ qty: null });

    await finish();
    expect(await rice(w.ctx.warehouse)).toMatchObject({ qty: 9 });
  });

  it('ревью 04: подсчёт склада и Маркета — закупщик не видит учёт этих точек ни в «Остатках» без фильтра, ни в остатках точки (/p/stock); админ видит', async () => {
    await stock(w.loc.market, w.products.rice, 5);
    await countWarehouse();
    data(await startInventory(w.ctx.market, { idempotencyKey: key() }));
    const counting = new Set<Id>([w.loc.warehouse, w.loc.market]);
    const rows = data(await runReport(w.ctx.purchaser, { reportId: 'balances', filters: {} })).rows.filter((r) => counting.has(r.locationId as Id));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(numbersIn(rows)).toEqual([]);
    for (const locationId of counting) expect(data(await getPointStock(w.ctx.purchaser, { locationId }))).toMatchObject({ blind: true });
    const adminRows = data(await runReport(w.ctx.admin, { reportId: 'balances', filters: {} })).rows.filter((r) => counting.has(r.locationId as Id));
    expect(adminRows.map((r) => r.qty).sort()).toEqual([10, 5].sort());
  });

  it('перерасход: приёмщику считающей точки — «учёт скрыт» без единого числа (отгрузка и списание); админу — с учётом; после завершения — с учётом', async () => {
    const shipOver = (c: Ctx) => ship(c, { idempotencyKey: key(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
      lines: [{ productId: w.products.rice, qty: 9999 }], reasonCode: null, reasonText: 'на банкет', photoIds: [],
      carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: T0.toISOString() } satisfies ShipInput);
    const writeOffOver = async (c: Ctx) => writeOff(c, { idempotencyKey: key(), lines: [{ productId: w.products.rice, qty: 9999 }], reasonCode: 'spoiled',
      reasonText: null, photoIds: [await fakePhoto(c, { purpose: 'damage' })], overdraftConfirmed: false, clientCreatedAt: T0.toISOString() });
    const shown = { code: 'VALIDATION', messageKey: 'movement.ship.overdraft',
      lines: [{ productId: w.products.rice, productName: expect.any(String), unit: 'kg', book: 10, shipping: 9999 }] };

    const finish = await countWarehouse();
    for (const r of [await shipOver(w.ctx.warehouse), await writeOffOver(w.ctx.warehouse)]) {
      const over = overdraftOf(r);
      expect(over).toEqual({ code: 'VALIDATION', messageKey: 'movement.ship.overdraftHidden',
        lines: [{ productId: w.products.rice, productName: expect.any(String), unit: 'kg', book: null, shipping: null }] });
      expect(numbersIn(over.lines)).toEqual([]);
    }
    expect(overdraftOf(await shipOver(asAdmin(w.loc.warehouse)))).toEqual(shown);
    expect(overdraftOf(await writeOffOver(asAdmin(w.loc.warehouse)))).toEqual(shown);

    await finish();
    const after = { ...shown, lines: [{ ...shown.lines[0], book: 9 }] };
    expect(overdraftOf(await shipOver(w.ctx.warehouse))).toEqual(after);
    expect(overdraftOf(await writeOffOver(w.ctx.warehouse))).toEqual(after);
  });
});
