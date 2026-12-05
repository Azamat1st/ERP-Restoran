import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { discrepancies, discrepancyLines } from '@/db/schema';
import { act, listAlerts } from '@/domain/alerts';
import { setMinStock } from '@/domain/catalog';
import { createDocument, getBalance, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { listTasks } from '@/domain/purchasing';
import { runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { cancelInventory, finishInventory, getInventory, getPointStock, saveInventoryCounts, startInventory } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const DAY = 86_400_000;
type R = { ok: boolean; error?: { code: string; meta?: Record<string, unknown> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const key = () => randomUUID();
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
/** Тот же приёмщик с другого устройства (§13: черновик инвентаризации живёт на сервере). */
const otherDevice = (c: Ctx): Ctx => ({ ...c, actor: { ...c.actor, deviceId: 'second-device' } });
const balance = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);
const start = (c: Ctx) => startInventory(c, { idempotencyKey: key() });
const save = (c: Ctx, inventoryId: Id, counts: { productId: Id; qty: number | null; unit?: string | null }[]) =>
  saveInventoryCounts(c, { inventoryId, counts });

/** Движение на точке документом выпуска или списания — так в тестах появляется и уходит остаток. */
async function move(locationId: Id, type: 'output' | 'write_off', productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type, kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}

/** Закупка «купил сам» с ценой — источник цены оценки (§9). */
async function purchased(productId: Id, qty: number, pricePerUnit: number) {
  await withTx((tx) => createDocument(tx, w.ctx.purchaser, { type: 'purchase', kind: 'self', status: 'in_transit', locationId: w.loc.warehouse,
    toLocationId: w.loc.warehouse, supplierId: w.suppliers.dairy, lines: [{ productId, qty, pricePerUnit }], idempotencyKey: key() }));
}

const shortageAlerts = async () => data(await listAlerts(w.ctx.admin, { type: ['inventory_shortage'] })).items;
const discrepancyOf = async (inventoryId: Id) => {
  const [d] = await getDb().select().from(discrepancies).where(eq(discrepancies.inventoryId, inventoryId));
  const lines = d ? await getDb().select().from(discrepancyLines).where(eq(discrepancyLines.discrepancyId, d.id)) : [];
  return { d, lines };
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('права', () => {
  it('инвентаризация — только склад и цех: ресторан, Маркет, закупщик и админ без точки или за ресторан получают FORBIDDEN', async () => {
    for (const c of [w.ctx.rest1, w.ctx.market, w.ctx.purchaser, w.ctx.admin, asAdmin(w.loc.rest1), asAdmin(w.loc.market)]) {
      expect(code(await start(c))).toBe('FORBIDDEN');
    }
    expect(code(await start(w.ctx.cex))).toBe('OK');
    expect(code(await start(asAdmin(w.loc.warehouse)))).toBe('OK');
  });

  it('чужая точка: цех, ресторан и закупщик не читают, не считают, не завершают и не отменяют инвентаризацию склада', async () => {
    const { inventoryId } = data(await start(w.ctx.warehouse));
    for (const c of [w.ctx.cex, w.ctx.rest1, w.ctx.purchaser]) {
      expect(code(await getInventory(c, { inventoryId }))).toBe('FORBIDDEN');
      expect(code(await save(c, inventoryId, [{ productId: w.products.rice, qty: 1 }]))).toBe('FORBIDDEN');
      expect(code(await finishInventory(c, { inventoryId, blanks: 'keep_book' }))).toBe('FORBIDDEN');
      expect(code(await cancelInventory(c, { inventoryId, reason: 'чужая точка' }))).toBe('FORBIDDEN');
    }
  });
});

describe('начало и лист', () => {
  it('первая инвентаризация точки без движений — «Начальные остатки» в counting; вторая на той же точке — CONFLICT; повтор ключа — та же', async () => {
    const k = key();
    const inv = data(await startInventory(w.ctx.warehouse, { idempotencyKey: k }));
    expect(inv).toMatchObject({ kind: 'opening', status: 'counting', lines: [] });
    expect(data(await startInventory(w.ctx.warehouse, { idempotencyKey: k })).inventoryId).toBe(inv.inventoryId);
    const second = await start(w.ctx.warehouse);
    expect(code(second)).toBe('CONFLICT');
    expect(second.ok ? null : second.error.meta?.inventoryId).toBe(inv.inventoryId);
    expect(code(await start(w.ctx.cex))).toBe('OK');
  });

  it('лист: товары с ненулевым остатком или движением за 90 дней, без цифр учёта; «+ Товар» добавляет любой', async () => {
    w.setNow(new Date(T0.getTime() - 100 * DAY));
    await move(w.loc.warehouse, 'output', w.products.milk, 5);
    await move(w.loc.warehouse, 'write_off', w.products.milk, 5);      // ноль и движения старше 90 дней — не в листе
    await move(w.loc.warehouse, 'output', w.products.rice, 10);        // остаток 10 — в листе
    w.setNow(new Date(T0.getTime() - 10 * DAY));
    await move(w.loc.warehouse, 'output', w.products.water, 6);
    await move(w.loc.warehouse, 'write_off', w.products.water, 6);     // ноль, но движение 10 дней назад — в листе
    w.setNow(T0);
    const inv = data(await start(w.ctx.warehouse));
    expect(inv.kind).toBe('regular');
    expect(inv.lines.map((l) => l.productId).sort()).toEqual([w.products.rice, w.products.water].sort());
    expect(inv.lines.every((l) => l.qty === null && l.pieces === null)).toBe(true);
    expect(Object.keys(inv.lines[0]).sort()).toEqual(['hasPieces', 'packUnits', 'pieces', 'productId', 'productName', 'qty', 'unit']);
    data(await save(w.ctx.warehouse, inv.inventoryId, [{ productId: w.products.lambMeat, qty: null }]));
    const after = data(await getInventory(w.ctx.warehouse, { inventoryId: inv.inventoryId }));
    expect(after.lines.map((l) => l.productId)).toContain(w.products.lambMeat);
  });
});

describe('подсчёт с разных устройств', () => {
  it('каждое число сразу на сервере: начатое на телефоне продолжается на ПК и там завершается', async () => {
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    await move(w.loc.warehouse, 'output', w.products.water, 12);
    const phone = w.ctx.warehouse;
    const pc = otherDevice(w.ctx.warehouse);
    const { inventoryId } = data(await start(phone));
    data(await save(phone, inventoryId, [{ productId: w.products.rice, qty: 1, unit: 'мешок' }]));
    const onPc = data(await getInventory(pc, { inventoryId }));
    expect(onPc.lines.find((l) => l.productId === w.products.rice)?.qty).toBe(25);
    data(await save(pc, inventoryId, [{ productId: w.products.water, qty: 11 }]));
    data(await finishInventory(pc, { inventoryId, blanks: 'block' }));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(25);
    expect(await balance(w.loc.warehouse, w.products.water)).toBe(11);
    expect(code(await save(phone, inventoryId, [{ productId: w.products.rice, qty: 3 }]))).toBe('CONFLICT');
    expect(code(await finishInventory(phone, { inventoryId, blanks: 'block' }))).toBe('CONFLICT');
  });
});

describe('завершение', () => {
  it('пустые строки: «блокировать» отказывает с их числом, «оставить учёт как есть» их остаток не трогает', async () => {
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    await move(w.loc.warehouse, 'output', w.products.water, 12);
    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 10 }]));
    const blocked = await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' });
    expect(code(blocked)).toBe('VALIDATION');
    expect(blocked.ok ? null : blocked.error.meta?.blanks).toBe(1);
    const res = data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'keep_book' }));
    expect(res.lines.map((l) => l.productId)).toEqual([w.products.rice]);
    expect(await balance(w.loc.warehouse, w.products.water)).toBe(12);
  });

  it('обычная: разница = посчитано − остаток на момент завершения; движения за подсчёт; недостача — расхождение по цене оценки и тревога', async () => {
    await purchased(w.products.rice, 10, 15_000);
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 7 }]));
    w.setNow(new Date(T0.getTime() + 30 * 60_000));
    await move(w.loc.warehouse, 'output', w.products.rice, 3);                    // пришло во время подсчёта: учёт 13
    const before = data(await getInventory(w.ctx.warehouse, { inventoryId }));
    expect(before.movementsDuringCount).toBe(1);
    const res = data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    expect(res).toMatchObject({ kind: 'regular', movementsDuringCount: 1, shortageValue: null, surplusValue: null });
    expect(res.lines).toEqual([expect.objectContaining({ productId: w.products.rice, expected: 13, counted: 7, diff: -6, value: null })]);
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(7);

    const { d, lines } = await discrepancyOf(inventoryId);
    expect(d).toMatchObject({ source: 'inventory', locationId: w.loc.warehouse, status: 'open', shortageValue: 90_000, surplusValue: 0 });
    expect(lines).toEqual([expect.objectContaining({ productId: w.products.rice, expectedQty: 13, receivedQty: 7, diffQty: -6, pricePerUnit: 15_000, value: -90_000 })]);

    const [alert] = await shortageAlerts();
    expect(alert).toMatchObject({ status: 'open', location: { id: w.loc.warehouse }, document: { id: inventoryId },
      responsible: { userId: w.ctx.warehouse.actor.userId }, data: expect.objectContaining({ shortageLines: 1, shortageValue: 90_000 }) });
    expect(alert.actions.map((a) => a.id)).toEqual(['write_off', 'employee_fault', 'accepted']);
    expect(alert.actions.find((a) => a.id === 'employee_fault')?.needsEmployee).toBe(true);
    const acted = data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'employee_fault', comment: null, employeeUserId: w.ctx.purchaser.actor.userId }));
    expect(acted.status).toBe('resolved');
    expect((await discrepancyOf(inventoryId)).d).toMatchObject({ status: 'resolved', resolution: 'employee_fault', employeeUserId: w.ctx.purchaser.actor.userId });
  });

  it('«Принято» ставит метку accepted; админ видит суммы в результате; излишек без недостачи тревоги не поднимает', async () => {
    await purchased(w.products.rice, 10, 10_000);
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    await move(w.loc.warehouse, 'output', w.products.milk, 4);
    const first = data(await start(asAdmin(w.loc.warehouse)));
    data(await save(asAdmin(w.loc.warehouse), first.inventoryId, [{ productId: w.products.rice, qty: 9.5 }, { productId: w.products.milk, qty: 5 }]));
    const res = data(await finishInventory(asAdmin(w.loc.warehouse), { inventoryId: first.inventoryId, blanks: 'block' }));
    expect(res.shortageValue).toBe(5_000);
    expect(res.lines.find((l) => l.productId === w.products.rice)?.value).toBe(-5_000);
    const [alert] = await shortageAlerts();
    data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'accepted', comment: 'усушка' }));
    expect((await discrepancyOf(first.inventoryId)).d).toMatchObject({ status: 'resolved', resolution: 'accepted', comment: 'усушка' });

    const second = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, second.inventoryId, [{ productId: w.products.rice, qty: 11 }, { productId: w.products.milk, qty: 5 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId: second.inventoryId, blanks: 'block' }));
    expect((await discrepancyOf(second.inventoryId)).lines).toHaveLength(1);
    expect(await shortageAlerts()).toHaveLength(1);
  });

  it('первая инвентаризация — «Начальные остатки»: остаток = посчитано, без строк расхождения и без тревоги (история 78)', async () => {
    const { inventoryId, kind } = data(await start(w.ctx.cex));
    expect(kind).toBe('opening');
    data(await save(w.ctx.cex, inventoryId, [{ productId: w.products.lambMeat, qty: 12.5 }]));
    const res = data(await finishInventory(w.ctx.cex, { inventoryId, blanks: 'block' }));
    expect(res.kind).toBe('opening');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(12.5);
    expect((await discrepancyOf(inventoryId)).d).toBeUndefined();
    expect(await shortageAlerts()).toHaveLength(0);
  });

  it('недостача опустила остаток склада ниже минимума — задача закупщику (история 76)', async () => {
    await move(w.loc.warehouse, 'output', w.products.rice, 30);
    data(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 25 }));
    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 20 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    const tasks = data(await listTasks(w.ctx.purchaser, {}));
    expect(tasks).toEqual([expect.objectContaining({ productId: w.products.rice, toLocationId: w.loc.warehouse, origin: 'min_stock' })]);
  });

  it('только излишек: расхождение сразу resolved с решением surplus_accepted («излишек принят»), без тревоги (D10)', async () => {
    await purchased(w.products.rice, 10, 10_000);
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 12 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    expect((await discrepancyOf(inventoryId)).d).toMatchObject({ status: 'resolved', resolution: 'surplus_accepted', shortageValue: 0, surplusValue: 20_000 });
    expect(await shortageAlerts()).toHaveLength(0);
  });
});

describe('отмена', () => {
  it('идущую отменяет автор; завершённую — только админ с причиной: обратные движения, тревога закрывается, расхождение снято', async () => {
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    const running = data(await start(w.ctx.warehouse));
    data(await cancelInventory(w.ctx.warehouse, { inventoryId: running.inventoryId, reason: '' }));
    expect(data(await getInventory(w.ctx.warehouse, { inventoryId: running.inventoryId })).status).toBe('cancelled');

    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 8 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(8);
    expect(code(await cancelInventory(w.ctx.warehouse, { inventoryId, reason: 'ошибся' }))).toBe('FORBIDDEN');
    expect(code(await cancelInventory(w.ctx.admin, { inventoryId, reason: '' }))).toBe('VALIDATION');
    data(await cancelInventory(w.ctx.admin, { inventoryId, reason: 'пересчитали неверно' }));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(10);
    expect((await shortageAlerts())[0].status).toBe('auto_closed');
    expect((await discrepancyOf(inventoryId)).d.status).toBe('superseded');
    expect(code(await cancelInventory(w.ctx.admin, { inventoryId, reason: 'ещё раз' }))).toBe('CONFLICT');
  });

  it('отмена завершённой после «Вина сотрудника»: расхождение superseded, решение снято, минуса в отчёте больше нет (D10)', async () => {
    await purchased(w.products.rice, 10, 10_000);
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 8 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    const [alert] = await shortageAlerts();
    data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'employee_fault', comment: 'недосмотр', employeeUserId: w.ctx.warehouse.actor.userId }));
    expect((await discrepancyOf(inventoryId)).d).toMatchObject({ status: 'resolved', resolution: 'employee_fault' });
    data(await cancelInventory(w.ctx.admin, { inventoryId, reason: 'пересчитали неверно' }));
    expect((await discrepancyOf(inventoryId)).d).toMatchObject({ status: 'superseded', resolution: null, employeeUserId: null });
    const report = data(await runReport(w.ctx.admin, { reportId: 'inventories', filters: {} }));
    expect(report.rows).toEqual([expect.objectContaining({ status: 'cancelled', shortageValue: null, surplusValue: null })]);
    expect(report.totals).toMatchObject({ shortageValue: 0, surplusValue: 0 });
  });
});

describe('/l/stock во время подсчёта (D10)', () => {
  it('пока идёт подсчёт, работники точки видят товары без количеств; админ — всё; другая точка и после завершения — с цифрами', async () => {
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    await move(w.loc.cex, 'output', w.products.lambMeat, 4);
    const stock = async (c: Ctx, locationId: Id) => data(await getPointStock(c, { locationId }));
    const qtyOf = (s: Awaited<ReturnType<typeof stock>>, productId: Id) => (s.blind ? undefined : s.rows.find((r) => r.productId === productId)?.qty);
    expect(qtyOf(await stock(w.ctx.warehouse, w.loc.warehouse), w.products.rice)).toBe(10);

    const { inventoryId } = data(await start(w.ctx.warehouse));
    const blind = await stock(w.ctx.warehouse, w.loc.warehouse);
    expect(blind.blind).toBe(true);
    expect(blind.rows.map((r) => r.productId)).toContain(w.products.rice);
    for (const r of blind.rows) expect(Object.keys(r).sort()).toEqual(['productId', 'productName', 'unit']);
    expect(qtyOf(await stock(asAdmin(w.loc.warehouse), w.loc.warehouse), w.products.rice)).toBe(10);
    expect(qtyOf(await stock(w.ctx.cex, w.loc.cex), w.products.lambMeat)).toBe(4);

    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 9 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'keep_book' }));
    expect(qtyOf(await stock(w.ctx.warehouse, w.loc.warehouse), w.products.rice)).toBe(9);
  });
});

describe('отчёт «Инвентаризации»', () => {
  it('строка на документ: вид, кто, строк, минус и плюс по цене оценки, статус', async () => {
    await purchased(w.products.rice, 10, 10_000);
    await move(w.loc.warehouse, 'output', w.products.rice, 10);
    const { inventoryId } = data(await start(w.ctx.warehouse));
    data(await save(w.ctx.warehouse, inventoryId, [{ productId: w.products.rice, qty: 8 }]));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'block' }));
    const report = data(await runReport(w.ctx.admin, { reportId: 'inventories', filters: {} }));
    expect(report.rows).toEqual([expect.objectContaining({ location: 'Склад', kind: 'regular', lineCount: 1, shortageValue: 20_000, surplusValue: 0,
      status: 'finished', by: w.ctx.warehouse.actor.fullName })]);
    expect(report.totals).toMatchObject({ shortageValue: 20_000, surplusValue: 0 });
    expect(code(await runReport(w.ctx.warehouse, { reportId: 'inventories', filters: {} }))).toBe('FORBIDDEN');
  });
});
