// «Сравнение ресторанов» (M-92): денежные колонки сходятся с ОПиУ, плиткой ФОТ экрана учредителей и отчётом расхождений кассы; нет данных — пусто, не ноль.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { cardTerminals, cashRegisters, shifts, zReports } from '@/db/schema';
import { countShiftClose, openShift, submitShift } from '@/domain/cash';
import { ensurePlace, postMoneyMovements, setRevenuePlan, upsertExpenseArticle, type MoneyLine } from '@/domain/money';
import { decideEmployeeRequest, recordTimesheet, submitEmployee } from '@/domain/payroll';
import { withTx } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { getFoundersDashboard } from './founders';
import { revenueRows } from './founders/queries';
import { LIVE_ROW, pnlValueSql } from './defs/incomeExpenseSql';
import { runReport } from './index';
import { getProjectsMap } from './projectsMap';

let w: World;
const NOW = new Date('2026-12-05T07:00:00Z');
const DAY = '2026-12-04';
const CARD = 150_000_00;
const CASH2 = 40_000_00;
const EXPENSE2 = 5_000_00;
const CHECKS = 50;
const DIFF = -300_00;
const PERIOD = { period: { from: '2026-12-01', to: DAY } };
const days = 4;
const monthDays = 31;

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey ?? ''}`);
  return r.data;
};

/** Смена ресторана 1 с выручкой картой за DAY; возвращает id смены. */
async function submitCardDay(): Promise<string> {
  w.setNow(new Date(`${DAY}T07:00:00Z`));
  const [{ id: terminal }] = await getDb().select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  const lines = [{ kind: 'revenue_card' as const, terminalId: terminal, amount: CARD }];
  const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 }));
  must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: 0, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx.rest1, { shiftId, submitKey: randomUUID(), lines }));
  return shiftId;
}

/** Ресторан 2: выручка наличными и расход прямо движениями денег (смены нет). */
async function postRest2() {
  const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' }));
  const till = await withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest2 }, NOW));
  const post = (lines: MoneyLine[]) => withTx((tx) => postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, lines, allowOverdraft: true }));
  const base = { placeId: till, locationId: w.loc.rest2, businessDate: DAY };
  await post([{ ...base, amountDelta: CASH2, flow: 'revenue_cash' } as MoneyLine]);
  await post([{ ...base, amountDelta: -EXPENSE2, flow: 'expense', articleId: article.id } as MoneyLine]);
}

async function hireCook() {
  w.setNow(new Date('2026-11-20T07:00:00Z'));
  const sent = must(await submitEmployee(w.ctx.chief, { idempotencyKey: randomUUID(), fullName: 'Повар', phone: '+7 900 111-00-01', position: 'Повар', employment: 'unofficial',
    locationId: w.loc.rest1, employerLegalEntityId: null, hireDate: '2026-11-01', rate: { kind: 'day', amount: 1_500_00, effectiveFrom: '2026-11-01' } }));
  must(await decideEmployeeRequest(w.ctx.admin, { requestId: sent.requestId, decision: 'approve' }));
  w.setNow(NOW);
  for (const day of ['2026-12-01', '2026-12-02']) {
    must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, workDate: day, entries: [{ employeeId: sent.employeeId, shifts: 1, hours: 8 }] }));
  }
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  const shiftId = await submitCardDay();
  const [{ id: registerId }] = await getDb().select({ id: cashRegisters.id }).from(cashRegisters).limit(1);
  await getDb().insert(zReports).values({ shiftId, revision: 1, cashRegisterId: registerId, checksCount: CHECKS, photoFileId: randomUUID(), createdAt: NOW });
  // разницу сданной смены в жизни меняет только исправление; тесту нужна «чужая» цифра, поэтому защиту (0041) на одну строку снимаем
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`alter table shifts disable trigger shifts_money_guard`);
    await tx.update(shifts).set({ diff: DIFF }).where(eq(shifts.id, shiftId));
    await tx.execute(sql`alter table shifts enable trigger shifts_money_guard`);
  });
  await postRest2();
  await hireCook();
  must(await setRevenuePlan(w.ctx.admin, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, month: '2026-12', amount: CARD * monthDays }));
});

describe('денежные колонки «Сравнения ресторанов»', () => {
  it('числа сходятся с ОПиУ, плиткой ФОТ экрана учредителей и отчётом расхождений кассы; где данных нет — пусто', async () => {
    const compare = must(await runReport(w.ctx.admin, { reportId: 'locations_compare', filters: PERIOD }));
    const r1 = compare.rows.find((r) => r.location === 'Ресторан 1');
    const r2 = compare.rows.find((r) => r.location === 'Ресторан 2');
    const pnl = must(await runReport(w.ctx.admin, { reportId: 'pnl', filters: PERIOD }));
    const pnlOf = (name: string) => pnl.rows.filter((r) => r.location === name).reduce((s, r) => s + Number(r.amount), 0);
    const tile = must(await getFoundersDashboard(w.ctx.admin, { locationId: w.loc.rest1 })).tiles.fot;
    const discrepancies = must(await runReport(w.ctx.admin, { reportId: 'cash_discrepancies', filters: PERIOD }));

    expect(r1).toMatchObject({ revenue: CARD, planPct: (CARD / (CARD * days)) * 100 * 1, checksCount: CHECKS, averageCheck: CARD / CHECKS, cashShare: 0, cashDiff: DIFF });
    expect(r1?.planPct).toBe(25);
    expect(r1?.fotPct).toBe(tile.pct);
    expect(r1?.fotPct).not.toBeNull();
    expect(r1?.profit).toBe(pnlOf('Ресторан 1'));
    expect(r1?.cashDiff).toBe(discrepancies.totals?.diff);
    expect(r2).toMatchObject({ revenue: CASH2, cashShare: 100, expenses: EXPENSE2, planPct: null, fotPct: null, checksCount: null, averageCheck: null, cashDiff: null });
    expect(r2?.profit).toBe(pnlOf('Ресторан 2'));
    expect(compare.totals).toMatchObject({ revenue: CARD + CASH2, profit: pnl.totals?.amount, cashDiff: DIFF, checksCount: CHECKS });
  });
});

describe('«Карта проектов»: к плану', () => {
  it('плитка точки с планом показывает выручку вчера к плану дня; точка без плана — null, а не ноль', async () => {
    w.setNow(NOW);
    const map = must(await getProjectsMap(w.ctx.admin));
    const money = (id: string) => map.tiles.find((t) => t.locationId === id)?.money;
    // План месяца CARD × 31 делится на 31 дня: план дня = CARD, выручка вчера = CARD.
    expect(money(w.loc.rest1)).toMatchObject({ revenue: CARD, planPct: 100 });
    expect(money(w.loc.rest2)).toMatchObject({ revenue: CASH2, planPct: null });
  });
});

describe('одна выручка в двух источниках', () => {
  it('выручка по движениям денег (pnlValueSql) и по сменам/Z (revenueRows) в стандартном сценарии совпадает по каждой точке со сменой', async () => {
    const byMoney = await getDb().execute<{ location_id: string; revenue: string }>(sql`SELECT m.location_id::text AS location_id, sum(${pnlValueSql('revenue')})::text AS revenue
      FROM money_movements m WHERE ${LIVE_ROW} AND m.business_date >= ${'2026-12-01'}::date AND m.business_date <= ${DAY}::date AND m.location_id IS NOT NULL GROUP BY m.location_id`);
    const money = new Map(byMoney.rows.map((r) => [r.location_id, Number(r.revenue)]));
    const shifts = new Map<string, number>();
    for (const r of await revenueRows({ from: '2026-12-01', to: DAY, locationIds: null })) shifts.set(r.locationId, (shifts.get(r.locationId) ?? 0) + r.revenue);

    expect(money.get(w.loc.rest1)).toBe(CARD);
    expect(shifts.get(w.loc.rest1)).toBe(CARD);
    // ресторан 2 заведён движениями без смены: в выручке по сменам его нет — сравниваем точки, где смена есть
    for (const [locationId, revenue] of shifts) expect(money.get(locationId)).toBe(revenue);
  });
});
