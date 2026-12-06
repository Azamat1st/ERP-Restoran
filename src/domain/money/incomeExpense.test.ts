// Доходы и расходы (M-34 – M-38): расход из каждого источника виден, перемещение — нет; доли выручки; обе тревоги; область отчётов.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, moneyDocEvents, moneyMovements } from '@/db/schema';
import { act, getAlert } from '@/domain/alerts';
import { updateSettings } from '@/domain/catalog';
import { withTx } from '@/domain/platform';
import { createMoneyDoc, transitionMoneyDoc } from './docs';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import {
  allocateByRevenue, checkOtherIncome, systemArticleId, ensurePlace, getGeneralExpenseShares, postMoneyMovements, upsertExpenseArticle, upsertIncomeArticle, type MoneyLine,
} from './index';

let w: World;
let article: Id;
const T0 = new Date('2026-12-04T07:00:00Z');
const sys = { now: T0 };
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
const at = (date: string, extra: Partial<MoneyLine>) => ({ businessDate: date, ...extra });
const rows = async (ctx: Ctx, reportId: 'expenses' | 'incomes' | 'rent' = 'expenses', filters: Record<string, unknown> = {}) => {
  const res = await runReport(ctx, { reportId, filters });
  if (!res.ok) throw new Error(`${res.error.code}`);
  return res.data;
};

describe('расходы: источники и перемещения (M-36)', () => {
  it('расход из смены, кассы менеджера, выписки и подотчёта виден; перемещения, подотчёт, выплаты и оплата товара и долга — нет', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const manager = await place({ kind: 'manager_cash', userId: w.ctx.cashman.actor.userId });
    const main = await place({ kind: 'main_cash' });
    const bank = await place({ kind: 'bank_account', refId: randomUUID(), legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 });
    const advance = await place({ kind: 'advance', userId: w.ctx.purchaser.actor.userId });
    const d = '2026-12-03';
    await post('doc', [manager, main].map((placeId) => ({ placeId, amountDelta: 10_000_00, flow: 'opening' }) as MoneyLine));
    const spend = (placeId: Id, amount: number, extra: Partial<MoneyLine> = {}): MoneyLine => at(d, { placeId, amountDelta: -amount, flow: 'expense', articleId: article, locationId: w.loc.rest1, ...extra }) as MoneyLine;
    await post('shift', [spend(till, 100_00)]);
    await post('doc', [spend(manager, 200_00)]);
    await post('bank_line', [spend(bank, 300_00, { legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 })]);
    await post('doc', [spend(advance, 400_00)]);
    // не расходы: по одному виду движения (M-36)
    await post('doc', [at(d, { placeId: till, amountDelta: -9_00, flow: 'transfer' }), at(d, { placeId: main, amountDelta: 9_00, flow: 'transfer' })] as MoneyLine[]);
    await post('doc', [at(d, { placeId: main, amountDelta: -8_00, flow: 'advance_issue' }), at(d, { placeId: advance, amountDelta: 8_00, flow: 'advance_issue' })] as MoneyLine[]);
    await post('doc', [at(d, { placeId: main, amountDelta: -7_00, flow: 'founder_payout', locationId: w.loc.rest1 })] as MoneyLine[]);
    await post('doc', [at(d, { placeId: bank, amountDelta: -6_00, flow: 'goods_payment', locationId: w.loc.rest1 })] as MoneyLine[]);
    await post('doc', [at(d, { placeId: bank, amountDelta: -5_00, flow: 'debt_payment', locationId: w.loc.rest1 })] as MoneyLine[]);
    await post('shift', [at(d, { placeId: till, amountDelta: -4_00, flow: 'salary_advance', locationId: w.loc.rest1 })] as MoneyLine[]);
    const page = await rows(w.ctx.chief);
    expect(page.rows.map((r) => r.amount).sort()).toEqual([100_00, 200_00, 300_00, 400_00]);
    expect(page.rows.map((r) => r.source).sort()).toEqual(['bank_line', 'doc', 'doc', 'shift']);
    expect(page.totals).toMatchObject({ amount: 1_000_00 });
  });

  it('управляющий видит расходы только своей точки, бухгалтер по ИП — только своих ИП, пустая область — ноль строк', async () => {
    const till1 = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const till2 = await place({ kind: 'point_till', locationId: w.loc.rest2 });
    const bank3 = await place({ kind: 'bank_account', refId: randomUUID(), legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip3 });
    const line = (placeId: Id, amount: number, extra: Partial<MoneyLine>) => at('2026-12-03', { placeId, amountDelta: -amount, flow: 'expense', articleId: article, ...extra }) as MoneyLine;
    await post('shift', [line(till1, 100_00, { locationId: w.loc.rest1 })]);
    await post('shift', [line(till2, 200_00, { locationId: w.loc.rest2 })]);
    await post('bank_line', [line(bank3, 300_00, { legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip3 })]);
    expect((await rows(w.ctx.rest1)).rows.map((r) => r.amount)).toEqual([100_00]);
    expect((await rows(w.ctx.rest2)).rows.map((r) => r.amount)).toEqual([200_00]);
    expect((await rows(w.ctx.ipacc)).rows).toEqual([]);
    expect((await rows(w.ctx.ipacc2)).rows.map((r) => r.amount)).toEqual([300_00]);
    expect((await rows(w.ctx.admin)).rows).toHaveLength(3);
    const noScope = await runReport(w.ctx.purchaser, { reportId: 'expenses', filters: {} });
    expect(noScope.ok).toBe(false);
  });

  it('обратные строки ревизии не удваивают расход', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const source = { kind: 'doc' as const, id: randomUUID() };
    const lines = [at('2026-12-03', { placeId: till, amountDelta: -50_00, flow: 'expense', articleId: article, locationId: w.loc.rest1 })] as MoneyLine[];
    await withTx(async (tx) => {
      await postMoneyMovements(tx, sys, { source, revision: 1, lines, allowOverdraft: true });
      const { reverseMoneyMovements } = await import('./movements');
      await reverseMoneyMovements(tx, sys, { source, revision: 1 });
    });
    expect((await rows(w.ctx.chief)).rows).toEqual([]);
  });
});

describe('общие расходы по доле выручки (M-38)', () => {
  it('сумма долей равна расходу до копейки; остаток — точке с наибольшей выручкой', () => {
    const shares = allocateByRevenue(100_00, [{ locationId: 'a', revenue: 1 }, { locationId: 'b', revenue: 1 }, { locationId: 'c', revenue: 1 }]);
    expect(shares.reduce((s, x) => s + x.share, 0)).toBe(100_00);
    const skewed = allocateByRevenue(1_000_001, [{ locationId: 'a', revenue: 3_333_333_33 }, { locationId: 'b', revenue: 6_666_666_67 }, { locationId: 'c', revenue: 0 }]);
    expect(skewed.map((s) => s.locationId)).toEqual(['a', 'b']);
    expect(skewed.reduce((s, x) => s + x.share, 0)).toBe(1_000_001);
    expect(skewed.find((s) => s.locationId === 'a')?.share).toBe(333_333);
    expect(allocateByRevenue(500, [{ locationId: 'a', revenue: 0 }])).toEqual([]);
  });

  it('команда делит расходы статей «общий» по выручке месяца и отказывает управляющему', async () => {
    const general = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда офиса', isGeneral: true });
    if (!general.ok) throw new Error('article');
    const office = await place({ kind: 'main_cash' });
    await post('doc', [{ placeId: office, amountDelta: 1_000_00, flow: 'opening' }]);
    const till1 = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const till2 = await place({ kind: 'point_till', locationId: w.loc.rest2 });
    await post('doc', [at('2026-12-02', { placeId: office, amountDelta: -100_01, flow: 'expense', articleId: general.data.id })] as MoneyLine[]);
    await post('shift', [at('2026-12-02', { placeId: till1, amountDelta: 30_000_00, flow: 'revenue_cash', locationId: w.loc.rest1 })] as MoneyLine[]);
    await post('shift', [at('2026-12-02', { placeId: till2, amountDelta: 70_000_00, flow: 'revenue_cash', locationId: w.loc.rest2 })] as MoneyLine[]);
    const res = await getGeneralExpenseShares(w.ctx.chief, { month: '2026-12' });
    if (!res.ok) throw new Error('shares');
    expect(res.data.total).toBe(100_01);
    expect(res.data.allocated.reduce((s, x) => s + x.share, 0)).toBe(100_01);
    expect(res.data.allocated.find((s) => s.locationId === w.loc.rest2)?.share).toBe(70_01);
    expect((await getGeneralExpenseShares(w.ctx.rest1, { month: '2026-12' })).ok).toBe(false);
  });
});

describe('тревога «дубль расхода» (M-37)', () => {
  const alertRows = () => getDb().select().from(alerts).where(eq(alerts.type, 'expense_duplicate'));
  const spend = async (placeId: Id, date: string, over: Partial<MoneyLine> = {}, kind: 'shift' | 'doc' = 'doc') =>
    post(kind, [at(date, { placeId, amountDelta: -500_00, flow: 'expense', articleId: article, locationId: w.loc.rest1, ...over })] as MoneyLine[]);

  it('поднимается при той же сумме, статье и точке с разницей в день и не поднимается при отличии', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await spend(till, '2026-12-03');
    await spend(till, '2026-12-04', { amountDelta: -501_00 });
    await spend(till, '2026-12-03', { locationId: w.loc.rest2 });
    await spend(till, '2026-12-06');
    expect(await alertRows()).toHaveLength(0);
    await spend(till, '2026-12-04');
    const rows = await alertRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('open');
  });

  it('две строки одного документа дублем не считаются', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const line = at('2026-12-03', { placeId: till, amountDelta: -500_00, flow: 'expense', articleId: article, locationId: w.loc.rest1 }) as MoneyLine;
    await post('doc', [line, line]);
    expect(await alertRows()).toHaveLength(0);
  });

  it('«Разные» закрывает тревогу, а «Это дубль» без документа отказывает, пока запись не исправлена у владельца', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await spend(till, '2026-12-03', {}, 'shift');
    await spend(till, '2026-12-03', {}, 'shift');
    const [alert] = await alertRows();
    const refused = await act(w.ctx.chief, { alertId: alert.id, actionId: 'duplicate' });
    expect(refused.ok).toBe(false);
    const different = await act(w.ctx.chief, { alertId: alert.id, actionId: 'different' });
    expect(different.ok).toBe(true);
  });
});

describe('«Это дубль»: отмена второго денежного документа (M-37)', () => {
  const dupAlert = async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const manager = await place({ kind: 'manager_cash', userId: w.ctx.cashman.actor.userId });
    await post('doc', [{ placeId: manager, amountDelta: 5_000_00, flow: 'opening' } as MoneyLine]);
    await post('shift', [at('2026-12-03', { placeId: till, amountDelta: -500_00, flow: 'expense', articleId: article, locationId: w.loc.rest1 })] as MoneyLine[]);
    const docId = await withTx(async (tx) => {
      const doc = await createMoneyDoc(tx, w.ctx.cashman, { type: 'manager_expense', fromPlaceId: manager, amount: 500_00, articleId: article,
        locationId: w.loc.rest1, businessDate: '2026-12-03', idempotencyKey: randomUUID() });
      await transitionMoneyDoc(tx, w.ctx.cashman, { docId: doc.id, to: 'done', allowOverdraft: true });
      return doc.id;
    });
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'expense_duplicate'));
    return { alert, docId };
  };

  it('объявленные поля показывают вторую запись человекочитаемо, а не «doc:uuid»', async () => {
    const { alert } = await dupAlert();
    const res = await getAlert(w.ctx.chief, { alertId: alert.id });
    if (!res.ok) throw new Error('alert');
    expect(res.data.details.map((d) => d.key)).toEqual(expect.arrayContaining(['firstId', 'secondId', 'secondSource']));
    expect(String(res.data.data.secondSource)).toMatch(/^Документ № \d+$/);
  });

  it('«Это дубль» отменяет второй документ: обратные движения, событие cancelled, тревога закрыта', async () => {
    const { alert, docId } = await dupAlert();
    const done = await act(w.ctx.chief, { alertId: alert.id, actionId: 'duplicate' });
    expect(done.ok).toBe(true);
    const moves = await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, docId));
    expect(moves.reduce((sum, m) => sum + m.amountDelta, 0)).toBe(0);
    expect(moves.some((m) => m.reversesId !== null)).toBe(true);
    const events = await getDb().select().from(moneyDocEvents).where(eq(moneyDocEvents.docId, docId));
    expect(events.some((e) => e.kind === 'status' && e.toStatus === 'cancelled')).toBe(true);
    expect((await getDb().select().from(alerts).where(eq(alerts.id, alert.id)))[0].status).not.toBe('open');
  });

  it('управляющий и закупщик на действии получают FORBIDDEN, тревога остаётся открытой', async () => {
    const { alert } = await dupAlert();
    for (const ctx of [w.ctx.rest1, w.ctx.purchaser]) {
      const res = await act(ctx, { alertId: alert.id, actionId: 'duplicate' });
      expect(res.ok ? 'ok' : res.error.code).toBe('FORBIDDEN');
    }
    expect((await getDb().select().from(alerts).where(eq(alerts.id, alert.id)))[0].status).toBe('open');
  });
});

describe('тревога «прочий доход не пришёл» (M-35)', () => {
  const alertRows = () => getDb().select().from(alerts).where(eq(alerts.type, 'other_income_missing'));
  const monthlyArticle = async () => {
    const made = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Парковка', recurrence: 'monthly', expectedAmount: 100_000_00, dayOfMonth: 5 });
    if (!made.ok) throw new Error('income article');
    return made.data.id;
  };
  const income = async (articleId: Id, amount: number, kind: 'doc' | 'bank_line' = 'bank_line') => {
    const main = await place({ kind: 'main_cash' });
    await post(kind, [at('2026-11-20', { placeId: main, amountDelta: amount, flow: 'other_income', articleId })] as MoneyLine[]);
  };
  const check = () => withTx((tx) => checkOtherIncome(tx, { now: new Date('2026-12-02T09:00:00Z') }));

  it('нет прихода за закончившийся месяц — тревога; повтор той же проверки не дублирует', async () => {
    await monthlyArticle();
    expect(await check()).toBe(1);
    expect(await check()).toBe(0);
    expect(await alertRows()).toHaveLength(1);
  });

  it('сумма в пределах 10% ожидаемой не тревожит, вне предела — тревожит', async () => {
    const id = await monthlyArticle();
    await income(id, 91_000_00);
    expect(await check()).toBe(0);
    await income(id, 30_000_00);
    expect(await check()).toBe(1);
  });

  it('допуск берётся из настроек: при 40% приход 70% ожидаемого не тревожит, при 10% — тревожит', async () => {
    const id = await monthlyArticle();
    await income(id, 70_000_00);
    expect(await check()).toBe(1);
    const set = await updateSettings(w.ctx.admin, { thresholds: { otherIncomeTolerancePct: 40 } });
    if (!set.ok) throw new Error('settings');
    expect(await check()).toBe(0);
    expect((await alertRows())[0].status).toBe('auto_closed');
  });

  it('статья без договора и дня платежа, заведённая после проверяемого месяца, за него не тревожит', async () => {
    const made = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Новая статья', recurrence: 'monthly', expectedAmount: 10_000_00 });
    if (!made.ok) throw new Error('income article');
    expect(await check()).toBe(0);
    w.setNow(new Date('2027-01-02T09:00:00Z'));
    expect(await withTx((tx) => checkOtherIncome(tx, { now: new Date('2027-01-02T09:00:00Z') }))).toBe(1);
  });

  it('наличный приход в кассе закрывает ожидание, а позднее поступление закрывает тревогу само', async () => {
    const id = await monthlyArticle();
    await income(id, 100_000_00, 'doc');
    expect(await check()).toBe(0);
    const other = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Реклама', recurrence: 'monthly', expectedAmount: 10_000_00, dayOfMonth: 10 });
    if (!other.ok) throw new Error('income article');
    expect(await check()).toBe(1);
    await income(other.data.id, 10_000_00);
    await check();
    expect((await alertRows())[0].status).toBe('auto_closed');
  });
});

describe('отчёты «Доходы» и «Аренда» (M-34)', () => {
  it('выручка — только из смен и по точке и дню, прочие доходы и излишки отдельно; аренду «оплачено» ставит только выписка', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const main = await place({ kind: 'main_cash' });
    const rent = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда кафе', isRent: true, tenant: 'ООО Кафе', recurrence: 'monthly', expectedAmount: 50_000_00 });
    if (!rent.ok) throw new Error('rent');
    const d = '2026-12-02';
    await post('shift', [at(d, { placeId: till, amountDelta: 10_000_00, flow: 'revenue_cash', locationId: w.loc.rest1 }), at(d, { placeId: till, amountDelta: -1_000_00, flow: 'refund', locationId: w.loc.rest1 }),
      at(d, { placeId: till, amountDelta: 20_00, flow: 'cash_surplus', locationId: w.loc.rest1 })] as MoneyLine[]);
    await post('bank_line', [at(d, { placeId: main, amountDelta: 50_000_00, flow: 'other_income', articleId: rent.data.id })] as MoneyLine[]);
    const page = await rows(w.ctx.chief, 'incomes');
    const byKind = Object.fromEntries(page.rows.map((r) => [r.kind as string, r.amount]));
    expect(byKind).toEqual({ revenue: 9_000_00, cash_surplus: 20_00, other_income: 50_000_00 });
    const rentPage = await rows(w.ctx.chief, 'rent', { month: '2026-12' });
    expect(rentPage.rows[0]).toMatchObject({ tenant: 'ООО Кафе', amount: 50_000_00, status: 'paid' });
    await post('doc', [at(d, { placeId: main, amountDelta: 5_000_00, flow: 'other_income', articleId: rent.data.id })] as MoneyLine[]);
    expect((await rows(w.ctx.chief, 'rent', { month: '2026-12' })).rows[0]).toMatchObject({ amount: 50_000_00 });
    expect((await rows(w.ctx.rest1, 'incomes')).rows.map((r) => r.kind).sort()).toEqual(['cash_surplus', 'revenue']);
  });
});

describe('системные статьи в отчётах: имя по словарю локали читающего', () => {
  const locale = (ctx: Ctx, l: 'ru' | 'uz'): Ctx => ({ ...ctx, actor: { ...ctx.actor, locale: l } });
  const names = async (reportId: 'expenses' | 'incomes', l: 'ru' | 'uz', kinds?: string[]) =>
    (await rows(locale(w.ctx.chief, l), reportId)).rows.filter((r) => !kinds || kinds.includes(String(r.kind))).map((r) => r.article).sort();
  const seed = async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const main = await place({ kind: 'main_cash' });
    const dishes = await withTx((tx) => systemArticleId(tx, 'dishes'));
    const rentIncome = await withTx((tx) => systemArticleId(tx, 'rent_income'));
    const other = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Прочее своё' });
    if (!other.ok || !dishes || !rentIncome) throw new Error('articles');
    await post('doc', [at('2026-12-03', { placeId: till, amountDelta: -10_00, flow: 'expense', articleId: dishes, locationId: w.loc.rest1 }),
      at('2026-12-03', { placeId: till, amountDelta: -20_00, flow: 'expense', articleId: article, locationId: w.loc.rest1 }),
      at('2026-12-03', { placeId: main, amountDelta: 30_00, flow: 'other_income', articleId: rentIncome }),
      at('2026-12-03', { placeId: main, amountDelta: 40_00, flow: 'other_income', articleId: other.data.id })] as MoneyLine[]);
  };
  it('расходы: системная статья на узбекском и русском — из словаря, своя — как в базе', async () => {
    await seed();
    expect(await names('expenses', 'uz')).toEqual(['Idish-tovoq', 'Хозтовары'].sort());
    expect(await names('expenses', 'ru')).toEqual(['Посуда', 'Хозтовары']);
  });
  it('доходы: системная статья «Аренда (доход)» переводится, своя — как в базе', async () => {
    await seed();
    const uz = await names('incomes', 'uz', ['other_income']);
    expect(uz).toContain('Прочее своё');
    expect(uz).toContain('Ijara (daromad)');
    expect(uz).not.toContain('Аренда (доход)');
    expect(await names('incomes', 'ru', ['other_income'])).toContain('Аренда (доход)');
  });
});
