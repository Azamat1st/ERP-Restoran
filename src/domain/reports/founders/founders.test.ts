// Экран учредителей (M-88 – M-90): число на плитке = итогу того, на что она ведёт; роли без денег не видят блоков; «Ждут решения» = Σ источников decide.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { cardTerminals, commissionRates, locationLegalEntities } from '@/db/schema';
import { countShiftClose, openShift, submitShift } from '@/domain/cash';
import { getWhereMoney, postOpeningBalance, setRevenuePlan } from '@/domain/money';
import { createFounderPayout } from '@/domain/money/founders';
import { getSupplierDebts, postOpeningSupplierDebt } from '@/domain/payables';
import { decideEmployeeRequest, getPayrollScreen, recordTimesheet, submitEmployee } from '@/domain/payroll';
import { listTaskSources, runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import type { Ctx, Id } from '@/domain/platform/types';
import { getFoundersDashboard, getPendingDecisions } from './index';

let w: World;
let terminalId: string;
const NOW = new Date('2026-12-05T07:00:00Z');
const YESTERDAY = '2026-12-04';
const WEEK_AGO = '2026-11-27';
const CARD = 150_000_00;
const WEEK_CARD = 100_000_00;
const MAIN = 500_000_00;
const DEBT = 500_000;
const MANAGER = 80_000_00;

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey ?? ''}`);
  return r.data;
};

/** Одна смена точки с выручкой картой в день `at`; кассы наличных у смены нет — закрытие равно открытию. По умолчанию ресторан 1. */
async function submitDay(at: Date, amount: number, who: 'rest1' | 'rest2' = 'rest1') {
  w.setNow(at);
  const [{ id: terminal }] = await getDb().select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc[who]));
  const lines = [{ kind: 'revenue_card' as const, terminalId: terminal, amount }];
  const { shiftId } = must(await openShift(w.ctx[who], { idempotencyKey: randomUUID(), locationId: w.loc[who], kind: 'single', openedCount: 0 }));
  must(await countShiftClose(w.ctx[who], { shiftId, closingCount: 0, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx[who], { shiftId, submitKey: randomUUID(), lines }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  [{ id: terminalId }] = await getDb().select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  await getDb().insert(commissionRates).values({ terminalId, pct: 1.5, effectiveFrom: '2026-01-01', createdAt: NOW });
  await submitDay(new Date(`${WEEK_AGO}T07:00:00Z`), WEEK_CARD);
  await submitDay(new Date(`${YESTERDAY}T07:00:00Z`), CARD);
  w.setNow(NOW);
});

describe('чёрная карточка «Выручка» и плитки', () => {
  it('выручка за вчера = итогу отчёта «Журнал отчётов» по её ссылке; к прошлой неделе — от выручки того дня', async () => {
    const dash = must(await getFoundersDashboard(w.ctx.admin));
    const report = must(await runReport(w.ctx.admin, { reportId: 'daily_reports', filters: { period: { from: YESTERDAY, to: YESTERDAY } } }));
    expect(report.totals?.revenue).toBe(CARD);
    expect(dash.date).toBe(YESTERDAY);
    expect(dash.revenue.total).toBe(report.totals?.revenue);
    expect(dash.revenue).toMatchObject({ lastWeek: WEEK_CARD, vsWeekPct: 50, plan: null, vsPlanPct: null, red: false });
    expect(dash.points.find((p) => p.locationId === w.loc.rest1)).toMatchObject({ revenue: CARD, reportStatus: 'submitted', plan: null });
  });

  it('план месяца делится по дням; ниже плана больше порога — красная; плана нет — plan null, а не ноль', async () => {
    const days = 31;
    must(await setRevenuePlan(w.ctx.admin, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, month: '2026-12', amount: CARD * 2 * days }));
    const dash = must(await getFoundersDashboard(w.ctx.admin));
    expect(dash.revenue.plan).toBe(CARD * 2);
    expect(dash.revenue.vsPlanPct).toBe(-50);
    expect(dash.revenue.red).toBe(true);
    expect(dash.daily).toHaveLength(30);
    expect(dash.daily.at(-1)).toMatchObject({ date: YESTERDAY, revenue: CARD, plan: CARD * 2 });
    expect(dash.daily.find((d) => d.date === WEEK_AGO)).toMatchObject({ revenue: WEEK_CARD, plan: null });
    expect(dash.planFact.rows.find((r) => r.locationId === w.loc.rest1)).toMatchObject({ plan: CARD * 2 * days, fact: CARD });
  });

  it('Наличные, Деньги на счетах, Долги и ФОТ % = числам экранов, куда ведут плитки', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: MAIN }));
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'manager_cash', userId: w.ctx.cashman.actor.userId }, amount: MANAGER }));
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: randomUUID(), supplierId: w.suppliers.meatYard, legalEntityId: undefined, amount: DEBT, dueDate: '2026-12-01' }));
    const { tiles } = must(await getFoundersDashboard(w.ctx.admin));
    const groups = must(await getWhereMoney(w.ctx.admin)).groups;
    const balance = (kind: string) => groups.find((g) => g.kind === kind)?.places.reduce((s, p) => s + p.balance, 0) ?? 0;
    expect(tiles.cash.total).toBe(balance('point_till') + balance('manager_cash') + balance('main_cash'));
    expect(tiles.cash.total).toBeGreaterThanOrEqual(MAIN + MANAGER);
    expect(tiles.cash.managerHeld).toBe(MANAGER);
    expect(tiles.accounts.total).toBe(balance('bank_account'));
    const debts = must(await getSupplierDebts(w.ctx.admin));
    const remaining = debts.suppliers.flatMap((s) => s.invoices).reduce((s, i) => s + i.remaining, 0);
    expect(tiles.debts).toMatchObject({ supplier: remaining, overdue: DEBT, red: true });
    // Плитка ведёт на отчёт «Долги поставщикам»: её число = его итогу «осталось».
    const report = must(await runReport(w.ctx.admin, { reportId: 'supplier_debts', filters: {} }));
    expect(report.totals?.remaining).toBe(tiles.debts.supplier);
    const sheet = must(await getPayrollScreen(w.ctx.admin, { month: '2026-12' }));
    const accrued = sheet.tiles.view === 'full' ? sheet.tiles.accrued : -1;
    expect(tiles.fot).toMatchObject({ month: '2026-12', accrued, revenue: CARD });
    expect(tiles.fot.pct).toBe(Math.round((accrued / CARD) * 1000) / 10);
  });
});

describe('права', () => {
  it('роли без денег и чужие роли не получают ни плиток, ни «Ждут решения» — FORBIDDEN', async () => {
    for (const who of [w.ctx.rest1, w.ctx.warehouse, w.ctx.cex, w.ctx.purchaser, w.ctx.cashman, w.ctx.ipacc]) {
      expect(await getFoundersDashboard(who)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await getPendingDecisions(who)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    expect((await getFoundersDashboard(w.ctx.chief)).ok).toBe(true);
  });

  it('фильтр по точке без выручки и по ИП, у которого нет этой точки, даёт ноль, а не выручку сети', async () => {
    expect(must(await getFoundersDashboard(w.ctx.admin, { locationId: w.loc.rest2 })).revenue.total).toBe(0);
    expect(must(await getFoundersDashboard(w.ctx.admin, { locationId: w.loc.rest1 })).revenue.total).toBe(CARD);
  });
});

/** Повар на дневной ставке с двумя выходами в декабре: начисление 3 000 на точке. */
async function hireCook(at: Id, ctx: Ctx, phone: string) {
  w.setNow(new Date('2026-11-20T07:00:00Z'));
  const sent = must(await submitEmployee(w.ctx.chief, { idempotencyKey: randomUUID(), fullName: `Повар ${phone}`, phone, position: 'Повар', employment: 'unofficial',
    locationId: at, employerLegalEntityId: null, hireDate: '2026-11-01', rate: { kind: 'day', amount: 1_500_00, effectiveFrom: '2026-11-01' } }));
  must(await decideEmployeeRequest(w.ctx.admin, { requestId: sent.requestId, decision: 'approve' }));
  w.setNow(NOW);
  for (const day of ['2026-12-01', '2026-12-02']) must(await recordTimesheet(ctx, { idempotencyKey: randomUUID(), locationId: at, workDate: day, entries: [{ employeeId: sent.employeeId, shifts: 1, hours: 8 }] }));
}

describe('видимость выручки в «Журнале отчётов»', () => {
  it('управляющий видит строки и итог выручки только своей точки (чужой управляющий — пусто); бух. по ИП, закупщик и кассир — FORBIDDEN', async () => {
    w.setNow(NOW);
    const filters = { period: { from: YESTERDAY, to: YESTERDAY } };
    const own = must(await runReport(w.ctx.rest1, { reportId: 'daily_reports', filters }));
    expect(own.rows.map((r) => r.location)).toEqual(['Ресторан 1']);
    expect(own.rows[0].revenue).toBe(CARD);
    expect(own.totals?.revenue).toBe(CARD);
    const admin = must(await runReport(w.ctx.admin, { reportId: 'daily_reports', filters }));
    expect(admin.totals?.revenue).toBe(CARD);
    // Управляющий ресторана 2 (выручки нет) чужую выручку не получает.
    const other = must(await runReport(w.ctx.rest2, { reportId: 'daily_reports', filters }));
    expect(other.rows).toEqual([]);
    expect(other.totals?.revenue ?? 0).toBe(0);
    for (const who of [w.ctx.ipacc, w.ctx.purchaser, w.ctx.cashman]) {
      expect(await runReport(who, { reportId: 'daily_reports', filters })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
  });
});

describe('ФОТ % и фильтр по ИП', () => {
  it('начисление и выручка режутся одним правилом: ИП с точкой ресторана 1 — её числа, ИП без этой точки — ноль, а не ФОТ всей сети', async () => {
    await hireCook(w.loc.rest1, w.ctx.rest1, '+7 900 111-00-01');
    await hireCook(w.loc.rest2, w.ctx.rest2, '+7 900 111-00-02');
    const all = must(await getFoundersDashboard(w.ctx.admin)).tiles.fot;
    expect(all.accrued).toBe(6_000_00);
    const db = getDb();
    await db.delete(locationLegalEntities);
    await db.insert(locationLegalEntities).values({ locationId: w.loc.rest1, legalEntityId: LE.ip1, isPrimary: true, createdAt: NOW });
    const sheet = must(await getPayrollScreen(w.ctx.admin, { month: '2026-12', place: w.loc.rest1 }));
    const own = sheet.tiles.view === 'full' ? sheet.tiles.accrued : -1;
    const mine = must(await getFoundersDashboard(w.ctx.admin, { legalEntityId: LE.ip1 })).tiles.fot;
    expect(own).toBe(3_000_00);
    expect(mine).toMatchObject({ accrued: own, revenue: CARD });
    const other = must(await getFoundersDashboard(w.ctx.admin, { legalEntityId: LE.ip2 })).tiles.fot;
    expect(other).toMatchObject({ accrued: 0, revenue: 0, pct: null });
  });
});

describe('«Ждут решения»', () => {
  it('число = строкам = сумме источников группы decide; выплата учредителю ждёт второго', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: MAIN }));
    must(await createFounderPayout(w.ctx.chief, { idempotencyKey: randomUUID(), amount: 1_000_00, payeeUserId: w.ctx.admin.actor.userId, source: 'main_cash' }));
    for (const who of [w.ctx.admin, w.ctx.admin2, w.ctx.chief]) {
      const pending = must(await getPendingDecisions(who));
      const bySource = await Promise.all(listTaskSources().filter((s) => s.workspaces.includes('network')).map(async (s) => (await s.list(who)).filter((row) => (row.group ?? s.group) === 'decide').length));
      expect(pending.items).toHaveLength(pending.total);
      expect(pending.total).toBe(bySource.reduce((a, b) => a + b, 0));
    }
    expect(must(await getPendingDecisions(w.ctx.admin2)).items.map((i) => i.sourceId)).toContain('alerts.open');
  });
});
