// Отгрузка покупателю и приёмка по факту (таск 08; часть A2B, решения 13, 15, 16, 21): права, цена на день отгрузки, возврат
// непринятого в остаток, долг на сумму принятого со сроком, исправление и отмена под закрытым месяцем, задача «Внести приёмку».
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { getBalance } from '@/domain/ledger';
import { decideClosedEdit } from '@/domain/money';
import { closeStockMonth, requestStockEdit } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { countMyTasks, listMyTasks, runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addSalesWorld, SALES_WORLD_PRICES, type SalesWorld } from '@/testkit/salesWorld';
import { acceptSale, cancelSale, correctSale, createSale, getCustomerPrices, getSale, listCustomers, setCustomerPrices } from './index';

const NOW = new Date('2026-12-10T07:00:00Z'); // 12:00 в поясе мира — «сегодня» 2026-12-10
const TODAY = '2026-12-10';
let w: World;
let s: SalesWorld;
const key = () => randomUUID();
type R = { ok: boolean; error?: { code: string; messageKey?: string; fields?: Record<string, string> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.messageKey && !r.error!.messageKey.startsWith('errors.') ? `${r.error!.code} ${r.error!.messageKey}` : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const at = (ctx: Ctx, locationId: Id): Ctx => ({ ...ctx, actingLocationId: locationId });
/** Пространство «точка» у того, кто работает в точке (как buildCtx на входе): задачи точки видны только там. */
const inPlace = (ctx: Ctx): Ctx => (ctx.actingLocationId ? { ...ctx, workspace: { kind: 'location', locationId: ctx.actingLocationId } } : ctx);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  s = await addSalesWorld(w);
});

const sell = (ctx: Ctx, lines: { productId: Id; qty: number }[], extra: Record<string, unknown> = {}) => createSale(ctx, {
  idempotencyKey: key(), customerId: s.customerId, lines, carrierText: '[демо] Водитель', note: null, overdraftConfirmed: true,
  clientCreatedAt: w.ctx.admin.now.toISOString(), ...extra });
const sellRice = async (qty = 10, ctx: Ctx = w.ctx.warehouse) => data(await sell(ctx, [{ productId: w.products.rice, qty }])).documentId;
const balance = async (locationId: Id) => (await withTx((tx) => getBalance(tx, { locationId, productId: w.products.rice }))).qty;
const accept = async (ctx: Ctx, documentId: Id, qty: number, extra: Record<string, unknown> = {}) => acceptSale(ctx, {
  idempotencyKey: key(), documentId, expectedRevision: 1, acceptedOn: TODAY, lines: [{ productId: w.products.rice, qty }],
  photoFileId: await fakePhoto(ctx), clientCreatedAt: w.ctx.admin.now.toISOString(), ...extra });
const debtRows = async (documentId: Id) => (await getDb().execute(sql`SELECT kind, amount_delta::bigint AS amount, business_date, due_date
  FROM customer_debt_entries WHERE sale_document_id = ${documentId}::uuid ORDER BY revision, created_at`)).rows
  .map((r) => { const row = r as { kind: string; amount: string; business_date: string; due_date: string | null }; return { ...row, amount: Number(row.amount) }; });

describe('createSale', () => {
  it('склад и Маркет отгружают: «в пути», остаток источника уменьшен, цена строки — цена покупателя на сегодня', async () => {
    const id = await sellRice(10);
    expect(await balance(w.loc.warehouse)).toBe(-10);
    const view = data(await getSale(w.ctx.admin, { documentId: id }));
    expect(view).toMatchObject({ status: 'in_transit', customer: { id: s.customerId }, lines: [{ shipped: 10, accepted: null, price: SALES_WORLD_PRICES.rice }],
      total: 10 * SALES_WORLD_PRICES.rice });
    expect(code(await sell(w.ctx.market, [{ productId: w.products.water, qty: 3 }]))).toBe('OK');
  });

  it('цех, ресторан и роли без права — FORBIDDEN; учредитель «за цех» — FORBIDDEN по типу точки', async () => {
    for (const ctx of [w.ctx.cex, w.ctx.rest1, w.ctx.purchaser, w.ctx.chief, w.ctx.cashman, at(w.ctx.admin, w.loc.cex)]) {
      expect(code(await sell(ctx, [{ productId: w.products.rice, qty: 1 }])), ctx.actor.role).toBe('FORBIDDEN');
    }
    expect(code(await sell(at(w.ctx.admin, w.loc.warehouse), [{ productId: w.products.rice, qty: 1 }]))).toBe('OK');
  });

  it('товар без утверждённой цены — VALIDATION со списком; повтор ключа — та же отгрузка, чужой автор — CONFLICT', async () => {
    const noPrice = await sell(w.ctx.warehouse, [{ productId: w.products.rice, qty: 1 }, { productId: w.products.milk, qty: 1 }]);
    expect(code(noPrice)).toBe('VALIDATION sales.err.noPrice');
    expect(!noPrice.ok && noPrice.error.meta).toMatchObject({ products: [{ productId: w.products.milk }] });
    const k = key();
    const first = data(await sell(w.ctx.warehouse, [{ productId: w.products.rice, qty: 2 }], { idempotencyKey: k }));
    expect(await sell(w.ctx.warehouse, [{ productId: w.products.rice, qty: 2 }], { idempotencyKey: k })).toMatchObject({ ok: true, replayed: true, data: first });
    expect(code(await sell(w.ctx.market, [{ productId: w.products.rice, qty: 2 }], { idempotencyKey: k }))).toBe('CONFLICT ledger.idempotencyKeyTaken');
    expect(await balance(w.loc.warehouse)).toBe(-2);
  });

  it('перерасход без подтверждения — VALIDATION movement.ship.overdraft', async () => {
    expect(code(await sell(w.ctx.warehouse, [{ productId: w.products.rice, qty: 5 }], { overdraftConfirmed: false }))).toBe('VALIDATION movement.ship.overdraft');
  });
});

describe('acceptSale', () => {
  it('фото обязательно; принято 6 из 10 — 4 вернулись в остаток; долг 6 × цена, срок = принято + 7 дней', async () => {
    const id = await sellRice(10);
    expect(code(await accept(w.ctx.warehouse, id, 6, { photoFileId: null }))).toBe('VALIDATION');
    expect(code(await accept(w.ctx.warehouse, id, 6))).toBe('OK');
    expect(await balance(w.loc.warehouse)).toBe(-6);
    expect(data(await getSale(w.ctx.admin, { documentId: id }))).toMatchObject({ status: 'received_with_discrepancy', acceptedOn: TODAY,
      lines: [{ shipped: 10, accepted: 6 }], total: 6 * SALES_WORLD_PRICES.rice, debt: { amount: 90_000, dueDate: '2026-12-17' } });
    expect(await debtRows(id)).toEqual([{ kind: 'shipment', amount: 90_000, business_date: TODAY, due_date: '2026-12-17' }]);
  });

  it('цена не пересчитывается: прайс поменяли после отгрузки, долг — по цене дня отгрузки', async () => {
    const id = await sellRice(2);
    data(await setCustomerPrices(w.ctx.admin, { idempotencyKey: key(), customerId: s.customerId, validFrom: TODAY,
      lines: [{ productId: w.products.rice, price: 99_000 }] }));
    data(await accept(w.ctx.warehouse, id, 2));
    expect(await debtRows(id)).toMatchObject([{ kind: 'shipment', amount: 2 * SALES_WORLD_PRICES.rice }]);
  });

  it('чужая точка — FORBIDDEN; больше отгруженного — VALIDATION; старая версия — CONFLICT; повтор ключа — replayed', async () => {
    const id = await sellRice(10);
    expect(code(await accept(w.ctx.market, id, 5))).toBe('FORBIDDEN');
    expect(code(await accept(w.ctx.rest1, id, 5))).toBe('FORBIDDEN');
    const over = await accept(w.ctx.warehouse, id, 11);
    expect(!over.ok && over.error.fields).toMatchObject({ 'lines.0.qty': 'sales.err.overShipped' });
    expect(code(await accept(w.ctx.warehouse, id, 5, { expectedRevision: 2 }))).toBe('CONFLICT sales.err.staleRevision');
    const k = key();
    const photo = await fakePhoto(w.ctx.warehouse);
    expect(code(await accept(w.ctx.warehouse, id, 10, { idempotencyKey: k, photoFileId: photo }))).toBe('OK');
    expect(await accept(w.ctx.warehouse, id, 10, { idempotencyKey: k, photoFileId: photo })).toMatchObject({ ok: true, replayed: true });
    expect(code(await accept(w.ctx.warehouse, id, 10))).toBe('CONFLICT ledger.statusChanged');
    expect(data(await getSale(w.ctx.warehouse, { documentId: id }))).toMatchObject({ status: 'received', total: null, debt: null });
  });
});

describe('correctSale и cancelSale', () => {
  it('исправление — гл. бухгалтер: поправка долга на разницу; склад — FORBIDDEN', async () => {
    const id = await sellRice(10);
    data(await accept(w.ctx.warehouse, id, 6));
    const fix = { idempotencyKey: key(), documentId: id, expectedRevision: 2, lines: [{ productId: w.products.rice, qty: 8 }], reason: 'пересчитали' };
    expect(code(await correctSale(w.ctx.warehouse, fix))).toBe('FORBIDDEN');
    expect(code(await correctSale(w.ctx.chief, fix))).toBe('OK');
    expect(await balance(w.loc.warehouse)).toBe(-8);
    expect((await debtRows(id)).map((r) => [r.kind, r.amount])).toEqual([['shipment', 90_000], ['correction', 30_000]]);
  });

  it('отмена до приёмки — склад, товар вернулся; после приёмки — только учредитель, долг обнулён', async () => {
    const before = await sellRice(4);
    data(await cancelSale(w.ctx.warehouse, { documentId: before, reason: 'не поехали' }));
    expect(await balance(w.loc.warehouse)).toBe(0);
    const id = await sellRice(10);
    data(await accept(w.ctx.warehouse, id, 10));
    expect(code(await cancelSale(w.ctx.warehouse, { documentId: id, reason: 'ошибка' }))).toBe('FORBIDDEN sales.err.adminCancels');
    expect(code(await cancelSale(w.ctx.chief, { documentId: id, reason: 'ошибка' }))).toBe('FORBIDDEN sales.err.adminCancels');
    data(await cancelSale(w.ctx.admin, { documentId: id, reason: 'ошибка' }));
    expect(await balance(w.loc.warehouse)).toBe(0);
    expect((await debtRows(id)).reduce((a, r) => a + r.amount, 0)).toBe(0);
  });

  it('закрытый месяц: приёмка проходит; исправление и отмена без разрешения — CONFLICT, с разрешением — проходят', async () => {
    w.setNow(new Date('2026-11-20T07:00:00Z'));
    const id = await sellRice(10);
    const second = await sellRice(3);
    w.setNow(NOW);
    data(await closeStockMonth(w.ctx.admin, { month: '2026-11' }));
    expect(code(await accept(w.ctx.warehouse, id, 7))).toBe('OK');
    const fix = (closedEditId?: Id) => correctSale(w.ctx.chief, { idempotencyKey: key(), documentId: id, expectedRevision: 2,
      lines: [{ productId: w.products.rice, qty: 9 }], reason: 'пересчитали', closedEditId });
    expect(code(await fix())).toBe('CONFLICT ledger.err.monthClosed');
    expect(code(await cancelSale(w.ctx.warehouse, { documentId: second, reason: 'не поехали' }))).toBe('CONFLICT ledger.err.monthClosed');
    const asked = data(await requestStockEdit(w.ctx.warehouse, { idempotencyKey: key(), documentId: id, reason: 'покупатель принял 9' }));
    data(await decideClosedEdit(w.ctx.admin, { requestId: asked.requestId, decision: 'approved' }));
    expect(code(await fix(asked.requestId))).toBe('OK');
  });
});

describe('задача, список покупателей, журнал', () => {
  it('«Внести приёмку»: у склада одна строка; count = длине list на всех ролях мира', async () => {
    const id = await sellRice(1);
    const mine = await listMyTasks(inPlace(w.ctx.warehouse), { source: 'sales.await_acceptance' });
    expect(mine.ok && mine.data.items.map((t) => t.href)).toEqual([`/l/sale/${id}/accept`]);
    for (const ctx of Object.values(w.ctx).map(inPlace)) {
      const list = await listMyTasks(ctx, { source: 'sales.await_acceptance' });
      const count = await countMyTasks(ctx, { source: 'sales.await_acceptance' });
      expect(count, ctx.actor.role).toBe(list.ok ? list.data.items.length : 0);
    }
    data(await accept(w.ctx.warehouse, id, 1));
    expect(await countMyTasks(inPlace(w.ctx.warehouse), { source: 'sales.await_acceptance' })).toBe(0);
  });

  it('список покупателей открыт складу и Маркету (только действующие), цены — нет; ресторану и цеху — FORBIDDEN', async () => {
    for (const ctx of [w.ctx.warehouse, w.ctx.market]) {
      expect(data(await listCustomers(ctx, {})).map((c) => c.id)).toEqual([s.customerId]);
      expect(code(await getCustomerPrices(ctx, { customerId: s.customerId }))).toBe('FORBIDDEN');
    }
    for (const ctx of [w.ctx.rest1, w.ctx.cex]) expect(code(await listCustomers(ctx, {}))).toBe('FORBIDDEN');
  });

  it('отгрузка покупателю видна в журнале учредителя; чужой точке карточка закрыта', async () => {
    const id = await sellRice(1);
    const journal = data(await runReport(w.ctx.admin, { reportId: 'journal', filters: {} }));
    expect(JSON.stringify(journal)).toContain('"sale"');
    expect(code(await getSale(w.ctx.rest1, { documentId: id }))).toBe('FORBIDDEN');
  });
});
