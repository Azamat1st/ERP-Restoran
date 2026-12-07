// Распределение прибыли за месяц (R51, D15, D16): доли учредителей с какого месяца, прибыль = итог ОПиУ сети, выплачено «за этот месяц», осталось.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { founderShares, moneyDocs } from '@/db/schema';
import { ensurePlace, postMoneyMovements, postOpeningBalance, upsertExpenseArticle } from '@/domain/money';
import { createFounderPayout, decideFounderPayout, setFounderShares, splitProfit } from '@/domain/money/founders';
import { createUser, setUserActive } from '@/domain/identity';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, WORLD_PASSWORD, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { runReport } from '../index';
import { getProfitDistribution } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:00:00Z');
const NOV_DAY = new Date('2026-11-15T07:00:00Z');
const NOV = { from: '2026-11-01', to: '2026-11-30' };
const INCOME = 1_000_001;
const GOODS = 3 * 100_000;
const PROFIT = INCOME - GOODS; // 700 001: прочий доход ресторана минус принятый рис
const SHARED_EXPENSE = 250_000;

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey ?? ''}`);
  return r.data;
};
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error?.code} ${r.error?.messageKey ?? ''}`.trim());

/** Ноябрь: прочий доход ресторана 1 и приёмка риса 3 × 100 000 там же. */
async function novemberProfit(): Promise<void> {
  w.setNow(NOV_DAY);
  await withTx(async (tx) => {
    const placeId = await ensurePlace(tx, { kind: 'main_cash' }, NOV_DAY);
    await postMoneyMovements(tx, w.ctx.chief, { source: { kind: 'doc', id: randomUUID() }, revision: 1,
      lines: [{ placeId, flow: 'other_income', amountDelta: INCOME, locationId: w.loc.rest1, businessDate: '2026-11-15' }] });
  });
  const who = w.ctx.purchaser;
  const bought = must(await submitPurchase(who, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
    noReceipt: false, receiptTotal: GOODS, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
    lines: [{ productId: w.products.rice, qty: 3, pricePerUnit: 100_000, priceConfirmed: true }], photos: [{ fileId: await fakePhoto(who, { purpose: 'receipt' }), role: 'receipt' }],
    clientCreatedAt: who.now.toISOString() })) as { documentId: string };
  const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: bought.documentId }));
  must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: bought.documentId,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 3 })), photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString() }));
  w.setNow(T0);
}

const shares = (ctx: Ctx, fromMonth: string, admin: number, admin2: number, idempotencyKey: string = randomUUID()) =>
  setFounderShares(ctx, { idempotencyKey, fromMonth, shares: [{ userId: w.ctx.admin.actor.userId, pct: admin }, { userId: w.ctx.admin2.actor.userId, pct: admin2 }] });

/** Выплата учредителю: создаёт гл. бухгалтер, подтверждает другой учредитель (ниже порога — одна подпись). */
async function payout(payee: Id, amount: number, profitMonth: string | undefined, confirm = true): Promise<Id> {
  const made = must(await createFounderPayout(w.ctx.chief, { idempotencyKey: randomUUID(), amount, payeeUserId: payee, source: 'main_cash', ...(profitMonth ? { profitMonth } : {}) }));
  const signer = payee === w.ctx.admin.actor.userId ? w.ctx.admin2 : w.ctx.admin;
  if (confirm) must(await decideFounderPayout(signer, { docId: made.docId, decision: 'approved' }));
  return made.docId;
}

const rowOf = <R extends { userId: Id }>(d: { rows: R[] }, ctx: Ctx) => d.rows.find((r) => r.userId === ctx.actor.userId);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 500_000_000 });
});

describe('splitProfit — делёж до копейки', () => {
  it('60/40 и убыток: наибольший остаток, сумма долей равна прибыли', () => {
    expect(splitProfit(700_001, [6000, 4000])).toEqual([420_001, 280_000]);
    expect(splitProfit(-700_001, [6000, 4000])).toEqual([-420_001, -280_000]);
    expect(splitProfit(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitProfit(0, [5000, 5000])).toEqual([0, 0]);
  });
});

describe('setFounderShares — доли учредителей', () => {
  it('учредитель — да; гл. бухгалтер и прочие — FORBIDDEN; сумма ≠ 100 и не все учредители — VALIDATION', async () => {
    for (const who of [w.ctx.chief, w.ctx.rest1, w.ctx.purchaser, w.ctx.cashman, w.ctx.ipacc]) expect(code(await shares(who, '2026-11', 60, 40))).toMatch(/^FORBIDDEN/);
    expect(code(await shares(w.ctx.admin, '2026-11', 60, 39.99))).toBe('VALIDATION founders.err.sharesSum');
    expect(code(await setFounderShares(w.ctx.admin, { idempotencyKey: randomUUID(), fromMonth: '2026-11', shares: [{ userId: w.ctx.admin.actor.userId, pct: 100 }] })))
      .toBe('VALIDATION founders.err.sharesFounders');
    expect(code(await shares(w.ctx.admin, '2026-13', 60, 40))).toMatch(/^VALIDATION/);
    expect(code(await shares(w.ctx.admin, '2026-11', 60.005, 39.995))).toMatch(/^VALIDATION/);
    expect(code(await shares(w.ctx.admin, '2026-11', 60.25, 39.75))).toBe('OK');
  });

  it('повтор ключа тем же учредителем — прежняя установка; другим — CONFLICT', async () => {
    const key = randomUUID();
    const first = must(await shares(w.ctx.admin, '2026-11', 60, 40, key));
    const again = must(await shares(w.ctx.admin, '2026-11', 60, 40, key));
    expect(again).toEqual({ ...first, replayed: true });
    expect(code(await shares(w.ctx.admin2, '2026-11', 60, 40, key))).toBe('CONFLICT ledger.idempotencyKeyTaken');
  });
});

/** Ждёт, пока чья-то транзакция встанет в очередь на замок (вторая отправка упёрлась в ещё не сохранённую первую). */
async function untilSomeoneWaitsOnLock(): Promise<void> {
  const POLL_MS = 20;
  const MAX_POLLS = 250;
  for (let i = 0; i < MAX_POLLS; i += 1) {
    const r = await getDb().execute<{ n: string }>(sql`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
    if (Number(r.rows[0].n) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('никто не ждёт замка');
}

describe('setFounderShares — гонка одного ключа', () => {
  it('вторая отправка того же ключа, пока первая ещё не сохранена, — повтор с той же установкой, а не ошибка индекса', async () => {
    const key = randomUUID();
    const firstSetId = randomUUID();
    let second: ReturnType<typeof shares> | null = null;
    await withTx(async (tx) => {
      await tx.insert(founderShares).values([[w.ctx.admin, 6000], [w.ctx.admin2, 4000]].map(([c, bp]) => ({ setId: firstSetId, userId: (c as Ctx).actor.userId,
        shareBp: bp as number, fromMonth: '2026-11', createdBy: w.ctx.admin.actor.userId, createdAt: T0, idempotencyKey: key })));
      second = shares(w.ctx.admin, '2026-11', 60, 40, key);
      await untilSomeoneWaitsOnLock();
    });
    expect(must(await second!)).toEqual({ setId: firstSetId, fromMonth: '2026-11', replayed: true });
    expect(await getDb().select().from(founderShares).where(eq(founderShares.idempotencyKey, key))).toHaveLength(2);
  });
});

/** Смена состава: «Админ 2» отключён, заведён «Админ 3» (активных учредителей не больше двух). */
async function replaceAdmin2(): Promise<Id> {
  must(await setUserActive(w.ctx.admin, { userId: w.ctx.admin2.actor.userId, active: false }));
  return must(await createUser(w.ctx.admin, { idempotencyKey: randomUUID(), fullName: 'Админ 3', login: 'admin3', role: 'admin', locationId: null, locale: 'ru',
    tempPassword: WORLD_PASSWORD })).userId;
}

describe('лист «Изменить доли» — нынешние учредители', () => {
  it('сменился состав: в листе нынешние активные, проценты из действующей установки, новому — пусто; установка с листа проходит', async () => {
    must(await shares(w.ctx.admin, '2026-11', 60, 40));
    const admin3 = await replaceAdmin2();
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    expect(d.sharesEdit.founders.map((f) => [f.name, f.pct])).toEqual([['Админ 1', 60], ['Админ 3', null]]);
    expect(d.sharesEdit.founders.map((f) => f.userId)).toEqual([w.ctx.admin.actor.userId, admin3]);
    const filled = d.sharesEdit.founders.map((f) => ({ userId: f.userId, pct: f.pct ?? 40 }));
    expect(code(await setFounderShares(w.ctx.admin, { idempotencyKey: randomUUID(), fromMonth: d.sharesEdit.fromMonth, shares: filled }))).toBe('OK');
  });

  it('долей ещё нет: в листе нынешние учредители поровну', async () => {
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    expect(d.sharesEdit.founders.map((f) => [f.name, f.pct])).toEqual([['Админ 1', 50], ['Админ 2', 50]]);
  });
});

describe('доли задним числом — не по оплаченному месяцу', () => {
  it('есть подтверждённая выплата за ноябрь: доли с ноября и раньше — VALIDATION, с декабря — да; неподтверждённая не мешает', async () => {
    await payout(w.ctx.admin.actor.userId, 10_000, '2026-11');
    await payout(w.ctx.admin.actor.userId, 10_000, '2026-12', false);
    expect(code(await shares(w.ctx.admin, '2026-11', 60, 40))).toBe('VALIDATION founders.err.sharesMonthPaid');
    expect(code(await shares(w.ctx.admin, '2026-10', 60, 40))).toBe('VALIDATION founders.err.sharesMonthPaid');
    expect(code(await shares(w.ctx.admin, '2026-12', 60, 40))).toBe('OK');
  });

  it('лист по умолчанию: просматриваемый месяц, если он после последнего оплаченного, иначе месяц за последним оплаченным', async () => {
    const fromOf = async (month: string) => must(await getProfitDistribution(w.ctx.admin, { month })).sharesEdit.fromMonth;
    expect(await fromOf('2026-11')).toBe('2026-11');
    await payout(w.ctx.admin.actor.userId, 10_000, '2026-11');
    expect([await fromOf('2026-11'), await fromOf('2026-10'), await fromOf('2027-01')]).toEqual(['2026-12', '2026-12', '2027-01']);
    await payout(w.ctx.admin.actor.userId, 10_000, '2026-12');
    expect(await fromOf('2026-12')).toBe('2027-01');
  });
});

describe('выплата учредителю — «За месяц»', () => {
  it('без месяца — прошлый месяц по поясу бизнеса; заданный — сохраняется; не месяц — VALIDATION', async () => {
    const byDefault = await payout(w.ctx.admin.actor.userId, 10_000, undefined, false);
    const given = await payout(w.ctx.admin.actor.userId, 10_000, '2026-10', false);
    const monthOf = async (id: Id) => (await getDb().select({ m: moneyDocs.profitMonth }).from(moneyDocs).where(eq(moneyDocs.id, id)))[0].m;
    expect([await monthOf(byDefault), await monthOf(given)]).toEqual(['2026-11', '2026-10']);
    expect(code(await createFounderPayout(w.ctx.chief, { idempotencyKey: randomUUID(), amount: 10_000, payeeUserId: w.ctx.admin.actor.userId, source: 'main_cash', profitMonth: '2026-11-01' })))
      .toMatch(/^VALIDATION/);
  });
});

describe('getProfitDistribution — прибыль за месяц', () => {
  it('прибыль = итог ОПиУ сети за месяц; без долей — поровну с меткой; гл. бухгалтер видит, прочие — FORBIDDEN', async () => {
    await novemberProfit();
    const d = must(await getProfitDistribution(w.ctx.chief, { month: '2026-11' }));
    const report = must(await runReport(w.ctx.chief, { reportId: 'pnl', filters: { period: NOV } }));
    expect(d.profit).toBe(PROFIT);
    expect(report.totals?.amount).toBe(PROFIT);
    expect(d.sharesDefault).toBe(true);
    expect(d.rows.map((r) => r.pct)).toEqual([50, 50]);
    expect(d.rows.map((r) => r.share).sort()).toEqual([350_000, 350_001]);
    for (const who of [w.ctx.rest1, w.ctx.ipacc, w.ctx.cashman, w.ctx.purchaser]) expect(code(await getProfitDistribution(who, { month: '2026-11' }))).toMatch(/^FORBIDDEN/);
  });

  it('60/40: доля, выплачено «за этот месяц» (только подтверждённые), осталось', async () => {
    await novemberProfit();
    must(await shares(w.ctx.admin, '2026-11', 60, 40));
    await payout(w.ctx.admin.actor.userId, 100_000, '2026-11');
    await payout(w.ctx.admin.actor.userId, 50_000, '2026-10');
    await payout(w.ctx.admin2.actor.userId, 30_000, '2026-11', false);
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    expect(d.sharesDefault).toBe(false);
    expect(rowOf(d, w.ctx.admin)).toMatchObject({ pct: 60, share: 420_001, paid: 100_000, left: 320_001 });
    expect(rowOf(d, w.ctx.admin2)).toMatchObject({ pct: 40, share: 280_000, paid: 0, left: 280_000 });
  });

  it('месяц без выручки и общий расход: прибыль сети = −расход целиком (делить по выручке нечего, но расход не пропадает)', async () => {
    const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда офиса' })).id;
    await withTx(async (tx) => {
      const placeId = await ensurePlace(tx, { kind: 'main_cash' }, NOV_DAY);
      await postMoneyMovements(tx, w.ctx.chief, { source: { kind: 'doc', id: randomUUID() }, revision: 1,
        lines: [{ placeId, flow: 'expense', articleId: article, amountDelta: -SHARED_EXPENSE, businessDate: '2026-11-15' }] });
    });
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    const report = must(await runReport(w.ctx.chief, { reportId: 'pnl', filters: { period: NOV } }));
    expect(d.profit).toBe(-SHARED_EXPENSE);
    expect(report.totals?.amount).toBe(-SHARED_EXPENSE);
    // Убыток: доли отрицательные, к выплате 0 — не «переплата» на всю долю убытка.
    expect(d.rows.map((r) => [r.share, r.paid, r.left])).toEqual([[-125_000, 0, 0], [-125_000, 0, 0]]);
  });

  it('убыток и выплата за месяц: переплата — ровно выплаченное сверх положительной доли (ноль)', async () => {
    const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда офиса' })).id;
    await withTx(async (tx) => {
      const placeId = await ensurePlace(tx, { kind: 'main_cash' }, NOV_DAY);
      await postMoneyMovements(tx, w.ctx.chief, { source: { kind: 'doc', id: randomUUID() }, revision: 1,
        lines: [{ placeId, flow: 'expense', articleId: article, amountDelta: -SHARED_EXPENSE, businessDate: '2026-11-15' }] });
    });
    await payout(w.ctx.admin.actor.userId, 30_000, '2026-11');
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    expect(rowOf(d, w.ctx.admin)).toMatchObject({ share: -125_000, paid: 30_000, left: -30_000 });
    expect(rowOf(d, w.ctx.admin2)).toMatchObject({ share: -125_000, paid: 0, left: 0 });
  });

  it('«выплачено» — все выплаты месяца: новому учредителю после установки и отключённому без долей — отдельной строкой «вне долей»', async () => {
    must(await shares(w.ctx.admin, '2026-11', 60, 40));
    const admin3 = await replaceAdmin2();
    await payout(admin3, 50_000, '2026-11');
    await payout(admin3, 7_000, '2026-11', false);
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    expect(d.rows.map((r) => r.name)).toEqual(['Админ 1', 'Админ 2']);
    expect(d.outsideRows).toEqual([{ userId: admin3, name: 'Админ 3', paid: 50_000 }]);
  });

  it('без долей выплата отключённому учредителю не теряется: строка «вне долей», делёж — между нынешними', async () => {
    await payout(w.ctx.admin2.actor.userId, 30_000, '2026-11');
    await replaceAdmin2();
    const d = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    expect(d.rows.map((r) => r.name)).toEqual(['Админ 1', 'Админ 3']);
    expect(d.outsideRows).toEqual([{ userId: w.ctx.admin2.actor.userId, name: 'Админ 2', paid: 30_000 }]);
  });

  it('новые доли с декабря не меняют ноябрь', async () => {
    await novemberProfit();
    must(await shares(w.ctx.admin, '2026-11', 60, 40));
    must(await shares(w.ctx.admin, '2026-12', 10, 90));
    const nov = must(await getProfitDistribution(w.ctx.admin, { month: '2026-11' }));
    const dec = must(await getProfitDistribution(w.ctx.admin, { month: '2026-12' }));
    expect([rowOf(nov, w.ctx.admin)?.pct, rowOf(nov, w.ctx.admin2)?.pct]).toEqual([60, 40]);
    expect([rowOf(dec, w.ctx.admin)?.pct, rowOf(dec, w.ctx.admin2)?.pct]).toEqual([10, 90]);
    expect(must(await getProfitDistribution(w.ctx.admin, { month: '2026-10' })).sharesDefault).toBe(true);
  });
});
