// Денежные отчёты таска 30: ДДС сходится с «Где деньги», ОПиУ делит общие расходы долей выручки и не берёт перемещения и выплаты,
// «Долги поставщикам» повторяют видимость книги долгов (чужой не видит чужих строк).
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { suppliers } from '@/db/schema';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { ensurePlace, getWhereMoney, postMoneyMovements, upsertExpenseArticle, type MoneyLine } from '@/domain/money';
import { submitPurchase } from '@/domain/purchasing';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport } from './index';

let w: World;
let article: Id;
const T0 = new Date('2026-12-04T07:00:00Z');
const sys = { now: T0 };
const D = '2026-12-03';
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  const made = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' });
  if (!made.ok) throw new Error('article');
  article = made.data.id;
});

const place = (ref: Parameters<typeof ensurePlace>[1]) => withTx((tx) => ensurePlace(tx, ref, T0));
const post = (kind: 'shift' | 'doc' | 'bank_line' | 'payout', lines: MoneyLine[]) =>
  withTx((tx) => postMoneyMovements(tx, sys, { source: { kind, id: randomUUID() }, revision: 1, lines, allowOverdraft: true }));
const line = (extra: Partial<MoneyLine>): MoneyLine => ({ businessDate: D, ...extra }) as MoneyLine;
const run = (ctx: Ctx, reportId: 'money_flow' | 'pnl' | 'supplier_debts', filters: Record<string, unknown> = {}) => runReport(ctx, { reportId, filters });
const ok = async (ctx: Ctx, reportId: 'money_flow' | 'pnl' | 'supplier_debts', filters: Record<string, unknown> = {}) => {
  const res = await run(ctx, reportId, filters);
  if (!res.ok) throw new Error(res.error.code);
  return res.data;
};
const PERIOD = { period: { from: '2026-12-01', to: '2026-12-31' } };

describe('ДДС (money_flow)', () => {
  it('сумма строк на конец периода равна «Наши деньги» из «Где деньги»; с началом позже остаток на начало даёт тот же итог', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const main = await place({ kind: 'main_cash' });
    const terminal = await place({ kind: 'transit_terminal', refId: randomUUID(), locationId: w.loc.rest1 });
    await post('doc', [line({ businessDate: '2026-11-20', placeId: main, amountDelta: 1_000_00, flow: 'opening' })]);
    await post('shift', [line({ placeId: till, amountDelta: 700_00, flow: 'revenue_cash', locationId: w.loc.rest1 }), line({ placeId: terminal, amountDelta: 500_00, flow: 'revenue_card', locationId: w.loc.rest1 })]);
    await post('shift', [line({ placeId: till, amountDelta: -100_00, flow: 'expense', articleId: article, locationId: w.loc.rest1 })]);
    await post('doc', [line({ placeId: till, amountDelta: -300_00, flow: 'transfer' }), line({ placeId: main, amountDelta: 300_00, flow: 'transfer' })]);
    await post('doc', [line({ placeId: terminal, amountDelta: -10_00, flow: 'commission', locationId: w.loc.rest1 })]);
    await post('doc', [line({ placeId: main, amountDelta: -50_00, flow: 'founder_payout' })]);

    const asOf = '2027-01-01T00:00:00Z';
    const where = await getWhereMoney(w.ctx.admin, { asOf });
    if (!where.ok) throw new Error('where');
    expect(where.data.total).toBe(2_040_00); // 1000 + 700 + 500 − 100 − 10 − 50, перемещение суммы не меняет
    const full = await ok(w.ctx.admin, 'money_flow', PERIOD);
    expect(full.totals).toMatchObject({ amount: where.data.total });
    expect(full.rows.map((r) => r.section)).toEqual(expect.arrayContaining(['receipts_sales', 'payments_expenses', 'payments_founders', 'internal', 'balance_start']));
    expect(full.rows.find((r) => r.section === 'payments_expenses')).toMatchObject({ amount: -100_00 });
    // перемещение не выручка и не расход: оба «конца» в сумме ноль и отдельного раздела нет
    const later = await ok(w.ctx.chief, 'money_flow', { period: { from: '2026-12-03', to: '2026-12-31' } });
    expect(later.totals).toMatchObject({ amount: where.data.total });
    expect(later.rows.filter((r) => r.section === 'balance_start').reduce((s, r) => s + Number(r.amount), 0)).toBe(1_000_00);
  });

  it('доступ и область: бух. по ИП видит только безнал своих ИП, остальные роли — FORBIDDEN; пустая область — ноль строк', async () => {
    const bank1 = await place({ kind: 'bank_account', refId: randomUUID(), legalEntityId: LE.ip1 });
    const bank3 = await place({ kind: 'bank_account', refId: randomUUID(), legalEntityId: LE.ip3 });
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await post('bank_line', [line({ placeId: bank1, amountDelta: 900_00, flow: 'other_income', legalEntityId: LE.ip1 }), line({ placeId: bank3, amountDelta: 400_00, flow: 'other_income', legalEntityId: LE.ip3 })]);
    await post('shift', [line({ placeId: till, amountDelta: 100_00, flow: 'revenue_cash', locationId: w.loc.rest1, legalEntityId: LE.ip1 })]);
    expect((await ok(w.ctx.ipacc, 'money_flow', PERIOD)).totals).toMatchObject({ amount: 900_00 });
    expect((await ok(w.ctx.ipacc2, 'money_flow', PERIOD)).totals).toMatchObject({ amount: 400_00 });
    for (const ctx of [w.ctx.cashman, w.ctx.rest1, w.ctx.purchaser]) expect((await run(ctx, 'money_flow', PERIOD)).ok, ctx.actor.fullName).toBe(false);
    const empty = await runReport({ ...w.ctx.ipacc, actor: { ...w.ctx.ipacc.actor, legalEntityIds: [] } }, { reportId: 'money_flow', filters: PERIOD });
    expect(empty.ok && empty.data.rows).toEqual([]);
  });
});

describe('ОПиУ (pnl)', () => {
  it('общие расходы делятся долей выручки, перемещения, выплаты учредителям и оплата товара в ОПиУ не входят; прибыль — итог', async () => {
    const till1 = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const till2 = await place({ kind: 'point_till', locationId: w.loc.rest2 });
    const main = await place({ kind: 'main_cash' });
    const bank = await place({ kind: 'bank_account', refId: randomUUID(), legalEntityId: LE.ip1 });
    await post('doc', [line({ placeId: main, amountDelta: 9_000_00, flow: 'opening' })]);
    await post('shift', [line({ placeId: till1, amountDelta: 1_000_00, flow: 'revenue_cash', locationId: w.loc.rest1 })]);
    await post('shift', [line({ placeId: till2, amountDelta: 3_000_00, flow: 'revenue_cash', locationId: w.loc.rest2 })]);
    await post('shift', [line({ placeId: till1, amountDelta: -100_00, flow: 'expense', articleId: article, locationId: w.loc.rest1 })]);
    await post('doc', [line({ placeId: main, amountDelta: -400_00, flow: 'expense', articleId: article })]); // общий расход без точки
    await post('doc', [line({ placeId: till1, amountDelta: -200_00, flow: 'transfer' }), line({ placeId: main, amountDelta: 200_00, flow: 'transfer' })]);
    await post('doc', [line({ placeId: main, amountDelta: -70_00, flow: 'founder_payout' })]);
    await post('bank_line', [line({ placeId: bank, amountDelta: -60_00, flow: 'goods_payment', legalEntityId: LE.ip1, locationId: w.loc.rest1 })]);

    const res = await ok(w.ctx.chief, 'pnl', PERIOD);
    const own = (loc: Id, kind: string) => res.rows.filter((r) => r.kind === kind && r.location === (loc === w.loc.rest1 ? 'Ресторан 1' : 'Ресторан 2'));
    expect(res.rows.filter((r) => r.kind === 'expense' && r.shared).map((r) => r.amount).sort((a, b) => Number(a) - Number(b))).toEqual([-300_00, -100_00]);
    expect(own(w.loc.rest1, 'revenue')[0]).toMatchObject({ amount: 1_000_00 });
    expect(own(w.loc.rest1, 'expense').filter((r) => !r.shared)[0]).toMatchObject({ amount: -100_00 });
    expect(res.totals).toMatchObject({ amount: 4_000_00 - 100_00 - 400_00 }); // прибыль
  });

  it('общий расход делится на три точки без потери копеек: итог ОПиУ = сумме строк до копейки', async () => {
    const main = await place({ kind: 'main_cash' });
    await post('doc', [line({ placeId: main, amountDelta: 9_000_00, flow: 'opening' })]);
    for (const loc of [w.loc.rest1, w.loc.rest2, w.loc.market]) {
      const till = await place({ kind: 'point_till', locationId: loc });
      await post('shift', [line({ placeId: till, amountDelta: 1_000_00, flow: 'revenue_cash', locationId: loc })]);
    }
    await post('doc', [line({ placeId: main, amountDelta: -100_00, flow: 'expense', articleId: article })]); // 10000 / 3 — неделимо
    const res = await ok(w.ctx.chief, 'pnl', PERIOD);
    const parts = res.rows.filter((r) => r.kind === 'expense' && r.shared).map((r) => Number(r.amount)).sort((a, b) => a - b);
    expect(parts).toEqual([-33_34, -33_33, -33_33]);
    expect(res.rows.reduce((s, r) => s + Number(r.amount), 0)).toBe(3_000_00 - 100_00);
    expect(res.totals).toMatchObject({ amount: 3_000_00 - 100_00 });
  });

  it('доступ: только учредитель и гл. бухгалтер', async () => {
    for (const ctx of [w.ctx.ipacc, w.ctx.cashman, w.ctx.rest1, w.ctx.purchaser]) expect((await run(ctx, 'pnl', PERIOD)).ok, ctx.actor.fullName).toBe(false);
    expect((await run(w.ctx.admin, 'pnl', PERIOD)).ok).toBe(true);
  });
});

describe('«Долги поставщикам» (supplier_debts)', () => {
  it('закупщик видит свои накладные, чужой закупщик — нет; управляющий до приёмки — нет; итоги = сумма строк', async () => {
    await getDb().update(suppliers).set({ paymentDelayDays: 7 }).where(eq(suppliers.id, w.suppliers.meatYard));
    const buy = async (who: World['ctx']['purchaser'], total: number) => {
      const photo = await fakePhoto(who, { purpose: 'receipt' });
      const r = await submitPurchase(who, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
        noReceipt: false, receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
        lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
        clientCreatedAt: who.now.toISOString() });
      if (!r.ok) throw new Error(r.error.code);
    };
    await buy(w.ctx.purchaser, 100_000);
    await buy(w.ctx.purchaser2, 40_000);
    const chief = await ok(w.ctx.chief, 'supplier_debts');
    expect(chief.rows.map((r) => r.remaining).sort()).toEqual([100_000, 40_000].sort());
    expect(chief.totals).toMatchObject({ remaining: 140_000, amount: 140_000, paid: 0 });
    const mine = await ok(w.ctx.purchaser, 'supplier_debts');
    expect(mine.rows.map((r) => r.remaining)).toEqual([100_000]);
    expect(mine.totals).toMatchObject({ remaining: 100_000 });
    expect((await ok(w.ctx.purchaser2, 'supplier_debts')).rows.map((r) => r.remaining)).toEqual([40_000]);
    expect((await ok(w.ctx.rest1, 'supplier_debts')).rows).toEqual([]); // слепота: поставка не принята
    expect((await ok(w.ctx.rest2, 'supplier_debts')).rows).toEqual([]);
    for (const ctx of [w.ctx.ipacc, w.ctx.cashman, w.ctx.warehouse]) expect((await run(ctx, 'supplier_debts')).ok, ctx.actor.fullName).toBe(false);
  });
});
