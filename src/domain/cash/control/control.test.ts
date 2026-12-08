import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, cardTerminals, cashRegisters, commissionRates, dailyReports, deliveryAggregators, locations, moneyMovements, shifts } from '@/db/schema';
import { upsertExpenseArticle, closePeriod, decideClosedEdit, postOpeningBalance } from '@/domain/money';
import { updateSettings, getSettings } from '@/domain/catalog';
import { runReport } from '@/domain/reports';
import { withTx } from '@/domain/platform';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { makePayrollWorld } from '@/testkit/payrollWorld';
import { confirmCashTransfer, countShiftClose, createCashHandover, createCashPickup, openShift, submitShift, type ShiftLineInput } from '../index';
import { reportDeadline } from '../dates';
import { managerCashCheck } from '../transfers/register';
import { checkDailyReport, getClosedEditRequest, listReportEvents, reportFixRows, reportOverdueCheck, requestReportEdit, requestReportFix, reviseReport, runCashCheck } from './index';

let w: World;
let reg: string; let term: string; let agg: string; let photo: string;
const DEC4 = new Date('2026-12-04T07:00:00Z');
const DAY = '2026-12-04';
const db = () => getDb();
const key = () => randomUUID();
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error?.code}:${r.error?.messageKey ?? ''}`);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DEC4);
  await makePayrollWorld(w);
  await db().update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
  await db().update(locations).set({ createdAt: new Date('2026-01-01T00:00:00Z') });
  [{ id: reg }] = await db().select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.locationId, w.loc.rest1));
  [{ id: term }] = await db().select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  [{ id: agg }] = await db().select({ id: deliveryAggregators.id }).from(deliveryAggregators);
  await db().insert(commissionRates).values([{ terminalId: term, pct: 1.5, effectiveFrom: '2026-01-01', createdAt: DEC4 }, { aggregatorId: agg, pct: 20, effectiveFrom: '2026-01-01', createdAt: DEC4 }]);
  must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Хозтовары' }));
  photo = await fakePhoto(w.ctx.rest1, { purpose: 'z_report' });
});

const revenue = (z = 41, card = 100_000_00, cumulative = 9_000_000_00): ShiftLineInput[] => [
  { kind: 'revenue_cash', registerId: reg, amount: 50_000_00, zNumber: z, checks: 120, cumulativeTotal: cumulative, photoFileId: photo },
  { kind: 'revenue_card', terminalId: term, amount: card },
  { kind: 'revenue_delivery', aggregatorId: agg, amount: 20_000_00 },
];
/** Открыть → пересчитать → сдать смену точки 1; наличные закрытия = открытие + 50 000 ₽. */
async function runShift(opened: number, lines: ShiftLineInput[], businessDate = DAY) {
  const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: opened, businessDate }));
  must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: opened + 50_000_00, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx.rest1, { shiftId, submitKey: key(), lines }));
  const [report] = await db().select().from(dailyReports).where(and(eq(dailyReports.locationId, w.loc.rest1), eq(dailyReports.businessDate, businessDate)));
  return { shiftId, reportId: report.id };
}
const netFlow = async (shiftId: string, flow: string) => Number((await db().select({ s: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements)
  .where(and(eq(moneyMovements.sourceId, shiftId), eq(moneyMovements.flow, flow as never))))[0].s);
const alertsOf = async (type: string) => db().select().from(alerts).where(eq(alerts.type, type as never));

describe('правка: повтор и разрешение закрытого', () => {
  it('чужой ключ повтора не отдаёт данные, а своя повторная правка — отдаёт', async () => {
    const { shiftId } = await runShift(10_000_00, revenue());
    const k = key();
    const first = must(await reviseReport(w.ctx.rest1, { idempotencyKey: k, shiftId, reason: 'правка карты', lines: revenue(41, 90_000_00) }));
    expect(must(await reviseReport(w.ctx.rest1, { idempotencyKey: k, shiftId, reason: 'правка карты', lines: revenue(41, 90_000_00) })).revision).toBe(first.revision);
    expect(code(await reviseReport(w.ctx.rest2, { idempotencyKey: k, shiftId, reason: 'правка карты', lines: revenue(41, 90_000_00) }))).toBe('FORBIDDEN:errors.forbidden');
    expect(code(await reviseReport(w.ctx.admin, { idempotencyKey: k, shiftId, reason: 'правка карты', lines: revenue(41, 90_000_00) }))).toBe('CONFLICT:ledger.idempotencyKeyTaken');
  });

  it('поддельный closedEditId у закрытого отчёта — отказ, даже если правка не двигает деньги', async () => {
    // смена без движений денег: пересчёт закрытия равен открытию, строк нет — косвенно (через движения) разрешение не проверится
    await db().update(locations).set({ hasCashRegister: false }).where(eq(locations.id, w.loc.rest1));
    const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: 5_000_00, businessDate: DAY }));
    must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: 5_000_00, lines: [], signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
    must(await submitShift(w.ctx.rest1, { shiftId, submitKey: key(), lines: [] }));
    const [{ id: reportId }] = await db().select({ id: dailyReports.id }).from(dailyReports).where(eq(dailyReports.locationId, w.loc.rest1));
    await db().update(dailyReports).set({ status: 'closed' }).where(eq(dailyReports.id, reportId));
    await withTx((tx) => closePeriod(tx, w.ctx.admin, { kind: 'day', scopeKey: w.loc.rest1, periodKey: DAY }));
    const res = await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'правка закрытого', lines: [], closedEditId: randomUUID() });
    expect(code(res)).toBe('CONFLICT:money.err.closedEditNotApproved');
    expect((await db().select().from(dailyReports).where(eq(dailyReports.id, reportId)))[0].status).toBe('closed');
  });
});

describe('«Проверен» и «Попросить правку» (M-23, M-21)', () => {
  it('«Проверен» ставит гл. бухгалтер, управляющий — нет; повтор безвреден', async () => {
    const { reportId } = await runShift(10_000_00, revenue());
    expect(code(await checkDailyReport(w.ctx.rest1, { reportId }))).toBe('FORBIDDEN:errors.forbidden');
    expect(must(await checkDailyReport(w.ctx.chief, { reportId }))).toEqual({ status: 'checked' });
    expect(must(await checkDailyReport(w.ctx.chief, { reportId }))).toEqual({ status: 'checked' });
    const [row] = await db().select().from(dailyReports).where(eq(dailyReports.id, reportId));
    expect(row).toMatchObject({ status: 'checked', checkedBy: w.ctx.chief.actor.userId });
  });

  it('«Попросить правку» снимает «Проверен» и даёт задачу управляющему, пока нет новой ревизии', async () => {
    const { shiftId, reportId } = await runShift(10_000_00, revenue());
    must(await checkDailyReport(w.ctx.chief, { reportId }));
    w.setNow(new Date(DEC4.getTime() + 60_000));
    expect(code(await requestReportFix(w.ctx.rest1, { reportId, comment: 'сверьте карты' }))).toBe('FORBIDDEN:errors.forbidden');
    must(await requestReportFix(w.ctx.chief, { reportId, comment: 'сверьте карты' }));
    expect((await db().select().from(dailyReports).where(eq(dailyReports.id, reportId)))[0].status).toBe('submitted');
    expect(await reportFixRows(w.ctx.rest1)).toHaveLength(1);
    w.setNow(new Date(DEC4.getTime() + 120_000));
    must(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'сверил с терминалом', lines: revenue(41, 90_000_00) }));
    expect(await reportFixRows(w.ctx.rest1)).toHaveLength(0);
  });
});

describe('правка сданного отчёта новой ревизией (M-21)', () => {
  it('ревизия +1 с причиной: деньги пересчитаны, «Проверен» снят, прежние суммы — в истории; повтор ключа — тот же итог', async () => {
    const { shiftId, reportId } = await runShift(10_000_00, revenue());
    must(await checkDailyReport(w.ctx.chief, { reportId }));
    expect(await netFlow(shiftId, 'revenue_card')).toBe(100_000_00);
    w.setNow(new Date(DEC4.getTime() + 60_000));
    const k = key();
    const done = must(await reviseReport(w.ctx.rest1, { idempotencyKey: k, shiftId, reason: 'ошибся в карте', lines: revenue(41, 90_000_00) }));
    expect(done.revision).toBe(2);
    expect(await netFlow(shiftId, 'revenue_card')).toBe(90_000_00);
    expect(must(await reviseReport(w.ctx.rest1, { idempotencyKey: k, shiftId, reason: 'ошибся в карте', lines: revenue(41, 90_000_00) }))).toMatchObject({ revision: 2 });
    expect((await db().select().from(shifts).where(eq(shifts.id, shiftId)))[0].currentRevision).toBe(2);
    expect((await db().select().from(dailyReports).where(eq(dailyReports.id, reportId)))[0]).toMatchObject({ status: 'submitted', checkedAt: null });
    const events = must(await listReportEvents(w.ctx.rest1, { reportId }));
    expect(events.map((e) => e.kind)).toEqual(['checked', 'revised']);
    expect(events[1]).toMatchObject({ reason: 'ошибся в карте', revision: 2, before: { diff: 0 } });
  });

  it('отказы: чужая точка, причина короче трёх знаков, правка, меняющая недостачу', async () => {
    const { shiftId } = await runShift(10_000_00, revenue());
    expect(code(await reviseReport(w.ctx.rest2, { idempotencyKey: key(), shiftId, reason: 'чужой отчёт', lines: revenue() }))).toBe('FORBIDDEN:errors.forbidden');
    expect((await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'a', lines: revenue() })).ok).toBe(false);
    const moreCash = revenue().map((l) => (l.kind === 'revenue_cash' ? { ...l, amount: 52_000_00 } : l));
    expect(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'меняю наличные', lines: moreCash })).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { lines: 'cashctl.err.changesShortage' } } });
  });

  it('закрытый отчёт: без разрешения учредителя нельзя, с разрешением — одна правка', async () => {
    const { shiftId, reportId } = await runShift(10_000_00, revenue());
    await db().update(dailyReports).set({ status: 'closed' }).where(eq(dailyReports.id, reportId));
    await withTx((tx) => closePeriod(tx, w.ctx.admin, { kind: 'day', scopeKey: w.loc.rest1, periodKey: DAY }));
    expect(code(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'правка закрытого', lines: revenue(41, 90_000_00) }))).toBe('CONFLICT:cashctl.err.closedNeedsPermit');
    const asked = must(await requestReportEdit(w.ctx.rest1, { idempotencyKey: key(), reportId, reason: 'нужна правка карты' }));
    expect(code(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'правка закрытого', lines: revenue(41, 90_000_00), closedEditId: asked.requestId }))).toBe('CONFLICT:money.err.closedEditNotApproved');
    expect(must(await getClosedEditRequest(w.ctx.rest1, { reportId }))).toMatchObject({ requestId: asked.requestId, state: 'pending', reason: 'нужна правка карты' });
    expect(code(await getClosedEditRequest(w.ctx.rest2, { reportId }))).toBe('NOT_FOUND:errors.notFound');
    must(await decideClosedEdit(w.ctx.admin, { requestId: asked.requestId, decision: 'approved' }));
    expect(must(await getClosedEditRequest(w.ctx.rest1, { reportId }))).toMatchObject({ requestId: asked.requestId, state: 'approved' });
    const done = must(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'правка закрытого', lines: revenue(41, 90_000_00), closedEditId: asked.requestId }));
    expect(done.revision).toBe(2);
    // M.3.4: закрытый отчёт после правки по разрешению остаётся закрытым — день закрыт, следующая правка — по новому разрешению
    expect((await db().select().from(dailyReports).where(eq(dailyReports.id, reportId)))[0].status).toBe('closed');
  });
});

describe('срок 10:00 (M-22)', () => {
  it('тревога report_overdue только после срока по поясу бизнеса и закрывается сама при сдаче', async () => {
    const { timezone, thresholds } = await getSettings();
    const deadline = reportDeadline(DAY, timezone, thresholds.reportDeadlineMinutes);
    const overdueKey = `report_overdue:${w.loc.rest1}:${DAY}`;
    const mine = async () => (await alertsOf('report_overdue')).filter((a) => a.dedupeKey === overdueKey);
    await reportOverdueCheck({ now: new Date(deadline.getTime() - 60_000) });
    expect(await mine()).toHaveLength(0);
    await reportOverdueCheck({ now: new Date(deadline.getTime() + 60_000) });
    expect(await mine()).toHaveLength(1);
    expect((await mine())[0].status).toBe('open');
    w.setNow(new Date(deadline.getTime() + 120_000));
    await runShift(10_000_00, revenue());
    expect((await mine())[0].status).toBe('auto_closed');
  });
});

describe('Z-контроль (M-23)', () => {
  it('пропуск номера Z — тревога z_report_gap; следующий номер подряд — нет', async () => {
    await runShift(10_000_00, revenue(41));
    w.setNow(new Date('2026-12-05T07:00:00Z'));
    await runShift(60_000_00, revenue(42, 100_000_00, 9_100_000_00), '2026-12-05');
    expect(await alertsOf('z_report_gap')).toHaveLength(0);
    w.setNow(new Date('2026-12-06T07:00:00Z'));
    await runShift(110_000_00, revenue(44, 100_000_00, 9_200_000_00), '2026-12-06');
    const gaps = await alertsOf('z_report_gap');
    expect(gaps).toHaveLength(1);
    expect(gaps[0].dedupeKey).toBe(`z_report_gap:${reg}:44`);
    expect(gaps[0].data).toMatchObject({ zNumber: 44, previousZ: 42, gap: 'number' });
  });

  it('нарастающий итог вырос меньше наличных смены — тревога', async () => {
    await runShift(10_000_00, revenue(41));
    w.setNow(new Date('2026-12-05T07:00:00Z'));
    await runShift(60_000_00, revenue(42, 100_000_00, 9_000_000_00 + 10_000_00), '2026-12-05');
    expect((await alertsOf('z_report_gap'))[0].data).toMatchObject({ zNumber: 42, gap: 'cumulative' });
  });
});

describe('«Журнал отчётов» (M-25)', () => {
  it('управляющий видит только свою точку, гл. бухгалтер — все; фильтр по статусу', async () => {
    const { reportId } = await runShift(10_000_00, revenue());
    must(await checkDailyReport(w.ctx.chief, { reportId }));
    const rows = async (ctx: World['ctx']['admin'], filters = {}) => { const r = must(await runReport(ctx, { reportId: 'daily_reports', filters })); return r.rows; };
    expect(await rows(w.ctx.rest1)).toHaveLength(1);
    expect(await rows(w.ctx.rest2)).toHaveLength(0);
    expect(await rows(w.ctx.chief)).toHaveLength(1);
    expect(await rows(w.ctx.chief, { status: 'submitted' })).toHaveLength(0);
    expect((await rows(w.ctx.rest1))[0]).toMatchObject({ status: 'checked', closing: 60_000_00 });
  });
});

describe('«Проверка» кассы (M-26)', () => {
  beforeEach(async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
  });

  it('слепой пересчёт: учёт и разница приходят после записи; выше порога — cash_discrepancy; управляющему нельзя', async () => {
    expect(code(await runCashCheck(w.ctx.rest1, { idempotencyKey: key(), target: { kind: 'point', locationId: w.loc.rest1 }, counted: 50_000 }))).toBe('FORBIDDEN:errors.forbidden');
    const small = must(await runCashCheck(w.ctx.chief, { idempotencyKey: key(), target: { kind: 'point', locationId: w.loc.rest1 }, counted: 99_900 }));
    expect(small).toMatchObject({ book: 100_000, diff: -100 });
    expect(await alertsOf('cash_discrepancy')).toHaveLength(0);
    const k = key();
    const big = must(await runCashCheck(w.ctx.chief, { idempotencyKey: k, target: { kind: 'point', locationId: w.loc.rest1 }, counted: 50_000 }));
    expect(big).toMatchObject({ book: 100_000, diff: -50_000, replayed: false });
    expect(must(await runCashCheck(w.ctx.chief, { idempotencyKey: k, target: { kind: 'point', locationId: w.loc.rest1 }, counted: 50_000 }))).toMatchObject({ replayed: true, auditId: big.auditId });
    const found = await alertsOf('cash_discrepancy');
    expect(found).toHaveLength(1);
    expect(found[0].data).toMatchObject({ auditId: big.auditId, amount: -50_000 });
  });

  it('деньги менеджера кассы проверяются тем же документом', async () => {
    const r = must(await runCashCheck(w.ctx.admin, { idempotencyKey: key(), target: { kind: 'manager', userId: w.ctx.cashman.actor.userId }, counted: 100 }));
    expect(r).toMatchObject({ book: 0, diff: 100 });
  });
});

describe('manager_cash_held (M-29, из ревью 11)', () => {
  const NOW = new Date('2026-12-05T08:00:00Z');
  const heldAlerts = async () => alertsOf('manager_cash_held');
  beforeEach(async () => {
    w.setNow(NOW);
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
  });
  async function pickedUp() {
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 90_000 }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: made.docId }));
  }

  it('выше лимита — тревога', async () => {
    must(await updateSettings(w.ctx.admin, { thresholds: { managerCashLimit: 50_000, managerHandoverDays: 30 } }));
    await pickedUp();
    await managerCashCheck({ now: NOW });
    expect(await heldAlerts()).toHaveLength(1);
  });

  it('7 дней без сдачи при деньгах ниже лимита — тревога, на шестой день — ещё нет', async () => {
    must(await updateSettings(w.ctx.admin, { thresholds: { managerCashLimit: 10_000_000, managerHandoverDays: 7 } }));
    await pickedUp();
    await managerCashCheck({ now: new Date(NOW.getTime() + 6 * 86_400_000) });
    expect(await heldAlerts()).toHaveLength(0);
    await managerCashCheck({ now: new Date(NOW.getTime() + 7 * 86_400_000) });
    expect(await heldAlerts()).toHaveLength(1);
  });

  it('после акта приёма тревога закрывается сразу, без часовой проверки', async () => {
    must(await updateSettings(w.ctx.admin, { thresholds: { managerCashLimit: 50_000, managerHandoverDays: 30 } }));
    await pickedUp();
    await managerCashCheck({ now: NOW });
    expect((await heldAlerts())[0].status).toBe('open');
    await managerCashCheck({ now: new Date(NOW.getTime() + 3_600_000) });
    expect((await heldAlerts())[0].status).toBe('open');
    const handed = must(await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: 90_000 }));
    must(await confirmCashTransfer(w.ctx.chief, { docId: handed.docId, countedByReceiver: 90_000 }));
    expect((await heldAlerts())[0].status).toBe('auto_closed'); // сразу после акта приёма, без часовой проверки
  });
});

describe('правка смены: повтор ключа под блокировкой смены (таск 24)', () => {
  it('два одновременных «Сохранить правку» с одним ключом — оба OK, второй replayed, ревизия одна', async () => {
    const { shiftId } = await runShift(10_000_00, revenue());
    const input = { idempotencyKey: key(), shiftId, reason: 'ошибся в карте', lines: revenue(41, 90_000_00) };
    const both = await Promise.all([reviseReport(w.ctx.rest1, input), reviseReport(w.ctx.rest1, input)]);
    expect(both.map(code)).toEqual(['OK', 'OK']);
    expect(both.filter((r) => r.ok && r.replayed)).toHaveLength(1);
    expect(both.map((r) => r.ok && r.data.revision)).toEqual([2, 2]);
    const [shift] = await db().select({ currentRevision: shifts.currentRevision }).from(shifts).where(eq(shifts.id, shiftId));
    expect(shift.currentRevision).toBe(2);
  });
});
