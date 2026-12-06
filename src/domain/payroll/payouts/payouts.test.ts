import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, employeeDebtEntries, employees, moneyDocs, moneyMovements, payrollPayouts } from '@/db/schema';
import { act, canResolveAlert, canSeeAlert } from '@/domain/alerts';
import { getTransferAct, issueFromMainCash } from '@/domain/cash';
import { ensurePlace, postOpeningBalance } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { addEmployeeDebt, decideEmployeeRequest, employeeDebtBalance, recordTimesheet, submitEmployee, transferEmployee } from '../index';
import { getPayrollScreen, setSheetStatus } from '../sheet';
import { cancelPayout, decideDismissal, deductAdvanceOverLimit, dismissEmployeeInternal, listPayouts, markSignatureReceived, monthAdvanceTotal, payCash, prepareDismissal } from './index';

let w: World;
const MONTH = '2026-12';
const DEC20 = new Date('2026-12-20T07:00:00Z');
const key = (): string => randomUUID();
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const failed = (r: { ok: boolean; error?: { code: string; messageKey: string } }) => (r.ok ? null : r.error);

async function hire(kind: 'day' | 'monthly', amount: number, name: string, phone: string): Promise<Id> {
  w.setNow(new Date('2026-11-20T07:00:00Z'));
  const sent = must(await submitEmployee(w.ctx.chief, { idempotencyKey: key(), fullName: name, phone, position: 'Повар', employment: 'unofficial', locationId: w.loc.rest1,
    employerLegalEntityId: null, hireDate: '2026-11-01', rate: { kind, amount, effectiveFrom: '2026-11-01' } }));
  must(await decideEmployeeRequest(w.ctx.admin, { requestId: sent.requestId, decision: 'approve' }));
  w.setNow(DEC20);
  return sent.employeeId;
}
const worked = async (employeeId: Id, days: number) => {
  for (let d = 1; d <= days; d += 1) {
    must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, workDate: `2026-12-${String(d).padStart(2, '0')}`, entries: [{ employeeId, shifts: 1, hours: 8 }] }));
  }
};
const fund = async (amount: number) => must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount }));
const mainBalance = async (): Promise<number> => withTx(async (tx) => {
  const placeId = await ensurePlace(tx, { kind: 'main_cash' }, DEC20);
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements).where(eq(moneyMovements.placeId, placeId));
  return Number(row.sum);
});
const approveSheet = async () => {
  must(await setSheetStatus(w.ctx.chief, { locationId: w.loc.rest1, month: MONTH, to: 'checked', expectedRevision: 0 }));
  must(await setSheetStatus(w.ctx.admin, { locationId: w.loc.rest1, month: MONTH, to: 'approved', expectedRevision: 1 }));
};
const rowOf = async (employeeId: Id) => {
  const s = must(await getPayrollScreen(w.ctx.chief, { month: MONTH }));
  const row = s.rows.find((r) => r.employeeId === employeeId);
  if (!row || row.view !== 'full') throw new Error('нет строки');
  return row;
};
const debtEntries = async (employeeId: Id) => getDb().select().from(employeeDebtEntries).where(eq(employeeDebtEntries.employeeId, employeeId));

beforeEach(async () => { await resetDb(); w = await makeWorld(); w.setNow(DEC20); });

describe('выдача зарплаты наличными из главной кассы (M-80)', () => {
  it('без утверждённой ведомости — CONFLICT; по утверждённой — выдаётся к выдаче, касса уменьшается, ведомость «Выплачено», зачёт долга пишется один раз', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 4);
    await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'shortage', amount: 1_000_00, comment: 'недостача' });
    await fund(50_000_00);
    expect(failed(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }))?.messageKey).toBe('payroll.err.sheetNotApproved');
    await approveSheet();
    const before = await rowOf(id);
    expect(before).toMatchObject({ accrued: 6_000_00, offset: 0, toPay: 6_000_00 });
    const k = key();
    const paid = must(await payCash(w.ctx.chief, { idempotencyKey: k, locationId: w.loc.rest1, month: MONTH }));
    expect(paid.payouts).toHaveLength(1);
    expect(paid.payouts[0]).toMatchObject({ employeeId: id, amount: 6_000_00 });
    expect(paid.sheetStatus).toBe('paid');
    expect(await mainBalance()).toBe(44_000_00);
    expect(await rowOf(id)).toMatchObject({ paid: 6_000_00, toPay: 0 });
    const again = await payCash(w.ctx.chief, { idempotencyKey: k, locationId: w.loc.rest1, month: MONTH });
    expect(again.ok && again.replayed).toBe(true);
    expect(await getDb().select().from(payrollPayouts)).toHaveLength(1);
    expect(await mainBalance()).toBe(44_000_00);
  });

  it('зачёт долга: на руки меньше на сумму зачёта, запись offset одна и не уменьшает долг на начало того же месяца', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    w.setNow(new Date('2026-11-25T09:00:00Z'));
    await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'broken_dishes', amount: 1_000_00, comment: 'посуда' });
    w.setNow(DEC20);
    await worked(id, 4);
    await fund(50_000_00);
    await approveSheet();
    const row = await rowOf(id);
    expect(row).toMatchObject({ debtStart: 1_000_00, offset: 1_000_00, toPay: 5_000_00, carry: 0 });
    expect(must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH })).payouts[0].amount).toBe(5_000_00);
    const offsets = (await debtEntries(id)).filter((e) => e.kind === 'offset');
    expect(offsets).toHaveLength(1);
    expect(offsets[0]).toMatchObject({ amountDelta: -1_000_00, effectiveMonth: MONTH });
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(0);
    expect(await rowOf(id)).toMatchObject({ debtStart: 1_000_00, offset: 1_000_00 });
  });

  it('выплата → отмена → изменение долга → повторная выплата: зачёт откатывается и пишется заново по новому долгу, без задвоения', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    w.setNow(new Date('2026-11-25T09:00:00Z'));
    await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'broken_dishes', amount: 1_000_00, comment: 'посуда' });
    w.setNow(DEC20);
    await worked(id, 4); await fund(50_000_00); await approveSheet();
    const first = must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }));
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(0);
    must(await cancelPayout(w.ctx.chief, { payoutId: first.payouts[0].payoutId, reason: 'выдали не тому' }));
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(1_000_00);
    w.setNow(new Date('2026-11-28T09:00:00Z'));
    await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'loan', amount: 500_00, comment: 'займ' });
    w.setNow(DEC20);
    expect(await rowOf(id)).toMatchObject({ debtStart: 1_500_00, offset: 1_500_00, toPay: 4_500_00 });
    const second = must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }));
    expect(second.payouts[0].amount).toBe(4_500_00);
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(0);
    const offsets = (await debtEntries(id)).filter((e) => e.kind === 'offset');
    expect(offsets.reduce((sum, e) => sum + e.amountDelta, 0)).toBe(-1_500_00);
    expect(offsets).toHaveLength(3);
  });

  it('начальный долг (M-8): повтор ключа не задваивает, долг попадает в зачёт ведомости', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    w.setNow(new Date('2026-11-30T09:00:00Z'));
    const opening = { idempotencyKey: key(), employeeId: id, kind: 'to_collect' as const, amount: 2_000_00, comment: 'Начальный остаток' };
    const first = must(await addEmployeeDebt(w.ctx.chief, opening));
    const again = await addEmployeeDebt(w.ctx.chief, opening);
    expect(again.ok && again.replayed).toBe(true);
    expect(first.balance).toBe(2_000_00);
    expect(await debtEntries(id)).toHaveLength(1);
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(2_000_00);
    w.setNow(DEC20);
    await worked(id, 4); await fund(50_000_00); await approveSheet();
    expect(await rowOf(id)).toMatchObject({ debtStart: 2_000_00, offset: 2_000_00, toPay: 4_000_00 });
    must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }));
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(0);
  });

  it('выплата за прошлый месяц уходит на точку, где сотрудник тогда работал (M-82)', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 4);
    w.setNow(new Date('2027-01-10T07:00:00Z'));
    must(await transferEmployee(w.ctx.admin, { idempotencyKey: key(), employeeId: id, toLocationId: w.loc.rest2, fromMonth: '2027-01' }));
    await fund(50_000_00); await approveSheet();
    const paid = must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }));
    expect(paid.payouts[0]).toMatchObject({ employeeId: id, amount: 6_000_00 });
    const [doc] = await getDb().select().from(moneyDocs).where(eq(moneyDocs.id, (await getDb().select().from(payrollPayouts))[0].moneyDocId as string));
    expect(doc).toMatchObject({ locationId: w.loc.rest1, employeeId: id, payrollMonth: MONTH });
    expect(failed(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest2, month: MONTH }))?.code).toBe('CONFLICT');
  });

  it('права: не гл. бухгалтер и не учредитель — FORBIDDEN', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 2);
    await fund(50_000_00); await approveSheet();
    expect(failed(await payCash(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }))?.code).toBe('FORBIDDEN');
    expect(failed(await payCash(w.ctx.ipacc, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }))?.code).toBe('FORBIDDEN');
  });

  it('отмена обратной записью: касса вернулась, запись «Отменена» с причиной, «Выплачено» вернулось в «Утверждено»; подпись отмечается и не отмечается у отменённой', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 2);
    await fund(50_000_00); await approveSheet();
    const { payouts } = must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }));
    const payoutId = payouts[0].payoutId;
    expect(must(await markSignatureReceived(w.ctx.chief, { payoutId })).payoutId).toBe(payoutId);
    expect(failed(await cancelPayout(w.ctx.chief, { payoutId, reason: 'ab' }))?.code).toBe('VALIDATION');
    expect(must(await cancelPayout(w.ctx.chief, { payoutId, reason: 'выдали не тому' })).sheetStatus).toBe('approved');
    expect(await mainBalance()).toBe(50_000_00);
    const [row] = await getDb().select().from(payrollPayouts).where(eq(payrollPayouts.id, payoutId));
    expect(row).toMatchObject({ status: 'cancelled', cancelReason: 'выдали не тому', cancelledByUserId: w.ctx.chief.actor.userId });
    expect(failed(await markSignatureReceived(w.ctx.chief, { payoutId }))?.messageKey).toBe('payroll.err.payoutCancelled');
    expect(failed(await cancelPayout(w.ctx.chief, { payoutId, reason: 'ещё раз' }))?.messageKey).toBe('payroll.err.payoutCancelled');
    const history = must(await listPayouts(w.ctx.chief, { month: MONTH }));
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ fullName: 'Иван Петров', status: 'cancelled', channel: 'cash', source: 'main_cash' });
    expect(must(await listPayouts(w.ctx.ipacc, { month: MONTH }))).toHaveLength(0);
    expect(failed(await listPayouts(w.ctx.rest1))?.code).toBe('FORBIDDEN');
  });
});

describe('история выплат: область бухгалтера по ИП (M-82)', () => {
  const insertPayout = async (employeeId: Id, at: string, channel: 'cash' | 'card', legalEntityId: string | null) =>
    getDb().insert(payrollPayouts).values({ employeeId, month: MONTH, channel, amount: 1_000_00, legalEntityId, status: 'active', source: channel === 'card' ? 'bank' : 'main_cash',
      createdAt: new Date(at) });

  it('бухгалтер по ИП видит только банковские выплаты своих ИП — и в «Истории», и в отчёте; отбор до limit, поздние наличные его не вытесняют', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await insertPayout(id, '2026-12-20T05:00:00Z', 'card', LE.ip1);
    await insertPayout(id, '2026-12-20T05:01:00Z', 'card', LE.ip3);
    for (const minute of ['10', '11', '12']) await insertPayout(id, `2026-12-20T05:${minute}:00Z`, 'cash', LE.ip1);
    const mine = must(await listPayouts(w.ctx.ipacc, { month: MONTH, limit: 2 }));
    expect(mine.map((r) => [r.channel, r.legalEntityId])).toEqual([['card', LE.ip1]]);
    const other = must(await listPayouts(w.ctx.ipacc2, { month: MONTH, limit: 2 }));
    expect(other.map((r) => [r.channel, r.legalEntityId])).toEqual([['card', LE.ip3]]);
    expect(must(await listPayouts(w.ctx.chief, { month: MONTH }))).toHaveLength(5);
    const day = { from: '2026-12-20', to: '2026-12-20' };
    const reportRows = must(await runReport(w.ctx.ipacc, { reportId: 'payroll_payouts', filters: { period: day } })).rows;
    expect(reportRows).toHaveLength(1);
    expect(reportRows[0]).toMatchObject({ kind: 'card' });
    expect(must(await runReport(w.ctx.chief, { reportId: 'payroll_payouts', filters: { period: day } })).rows).toHaveLength(5);
  });
});

describe('зарплатный аванс из главной кассы (M-102) и тревога выше порога (M-74)', () => {
  const advanceInput = (employeeId: Id, amount: number, acknowledged?: boolean) =>
    ({ idempotencyKey: key(), purpose: 'salary_advance' as const, amount, employeeId, month: MONTH, acknowledged });

  it('аванс ложится в «Авансы» ведомости листа сотрудника; без 50% проверка молчит; повтор ключа не задваивает', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 4); await fund(50_000_00);
    const input = advanceInput(id, 2_000_00);
    const done = must(await issueFromMainCash(w.ctx.chief, input));
    expect(done.status).toBe('done');
    expect(must(await issueFromMainCash(w.ctx.chief, input)).replayed).toBe(true);
    expect(await mainBalance()).toBe(48_000_00);
    expect(await rowOf(id)).toMatchObject({ advances: 2_000_00, toPay: 4_000_00 });
    expect(failed(await issueFromMainCash(w.ctx.rest1, advanceInput(id, 100_00)))?.code).toBe('FORBIDDEN');
  });

  it('печатная форма выдачи: акт несёт сотрудника и расчётный месяц для подписи сотрудника (PIN не нужен)', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 4); await fund(50_000_00);
    const done = must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 2_000_00)));
    const act = must(await getTransferAct(w.ctx.chief, { docId: done.docId }));
    expect(act).toMatchObject({ flow: 'salary_advance', employeeName: 'Иван Петров', payrollMonth: MONTH, amount: 2_000_00 });
    expect(failed(await getTransferAct(w.ctx.rest1, { docId: done.docId }))?.code).toBe('FORBIDDEN');
  });

  it('выше 50% ожидаемой — отказ, «согласовано» пропускает; тревога одна на сотрудника и месяц; «Удержать» списывает превышение один раз', async () => {
    const id = await hire('monthly', 40_000_00, 'Мария Орлова', '+7 900 111-00-02');
    await fund(500_000_00);
    expect(failed(await issueFromMainCash(w.ctx.chief, advanceInput(id, 25_000_00)))?.messageKey).toBe('cash.advance.overLimit');
    must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 25_000_00, true)));
    must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 1_000_00, true)));
    const raised = await getDb().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'));
    expect(raised).toHaveLength(1);
    expect(raised[0].dedupeKey).toBe(`payroll_advance_over_limit:${id}:${MONTH}`);
    expect(failed(await act(w.ctx.rest1, { alertId: raised[0].id, actionId: 'deduct' }))).not.toBeNull();
    must(await act(w.ctx.chief, { alertId: raised[0].id, actionId: 'deduct' }));
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(6_000_00);
    await withTx((tx) => deductAdvanceOverLimit(tx, w.ctx.chief, raised[0].data));
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(6_000_00);
    expect((await debtEntries(id)).filter((e) => e.kind === 'overpayment')).toHaveLength(1);
  });

  it('неутверждённые предложения входят в сумму месяца: три по 40% до утверждения — второе упирается в порог и поднимает тревогу', async () => {
    const id = await hire('monthly', 400_000_00, 'Мария Орлова', '+7 900 111-00-02');
    await fund(2_000_000_00);
    const first = must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 160_000_00)));
    expect(first.status).toBe('awaiting_approval');
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'))).toHaveLength(0);
    const second = await issueFromMainCash(w.ctx.chief, advanceInput(id, 160_000_00));
    expect(failed(second)?.messageKey).toBe('cash.advance.overLimit');
    must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 160_000_00, true)));
    const raised = await getDb().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'));
    expect(raised).toHaveLength(1);
    expect(raised[0].data).toMatchObject({ total: 320_000_00, limit: 200_000_00 });
    must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 160_000_00, true)));
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'))).toHaveLength(1);
  });

  it('адресаты тревоги по видимости: управляющий той же точки и гл. бухгалтер видят и решает бухгалтер; закупщик и управляющий другой точки — нет', async () => {
    const id = await hire('monthly', 40_000_00, 'Мария Орлова', '+7 900 111-00-02');
    await fund(500_000_00);
    must(await issueFromMainCash(w.ctx.chief, advanceInput(id, 25_000_00, true)));
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'));
    expect(alert.locationId).toBe(w.loc.rest1);
    const view = { type: alert.type, locationId: alert.locationId, data: alert.data, responsibleUserId: alert.responsibleUserId };
    expect(canSeeAlert(w.ctx.rest1.actor, view)).toBe(true);
    expect(canSeeAlert(w.ctx.chief.actor, view)).toBe(true);
    expect(canSeeAlert(w.ctx.purchaser.actor, view)).toBe(false);
    expect(canSeeAlert(w.ctx.rest2.actor, view)).toBe(false);
    expect(canResolveAlert(w.ctx.chief.actor, view)).toBe(true);
    expect(canResolveAlert(w.ctx.rest1.actor, view)).toBe(false);
  });
});

describe('увольнение и окончательный расчёт (M-84)', () => {
  const prepare = (id: Id, debtDecision: 'deduct' | 'forgive' | 'leave') => ({ idempotencyKey: key(), employeeId: id, date: '2026-12-18', reason: 'own_wish' as const, debtDecision });

  it('гл. бухгалтер готовит, учредитель утверждает: «уволен» с кодом причины; «простить» списывает долг; свою подготовку учредитель сам не утверждает', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'loan', amount: 3_000_00, comment: 'займ' });
    expect(failed(await prepareDismissal(w.ctx.rest1, prepare(id, 'forgive')))?.code).toBe('FORBIDDEN');
    const input = prepare(id, 'forgive');
    const { dismissalId } = must(await prepareDismissal(w.ctx.chief, input));
    expect(must(await prepareDismissal(w.ctx.chief, input)).dismissalId).toBe(dismissalId);
    expect(failed(await prepareDismissal(w.ctx.chief, prepare(id, 'leave')))?.messageKey).toBe('payroll.err.dismissalOpen');
    expect(failed(await decideDismissal(w.ctx.chief, { dismissalId, decision: 'approved' }))?.code).toBe('FORBIDDEN');
    expect(must(await decideDismissal(w.ctx.admin, { dismissalId, decision: 'approved' })).status).toBe('approved');
    const [e] = await getDb().select().from(employees).where(eq(employees.id, id));
    expect(e).toMatchObject({ status: 'dismissed', dismissalReason: 'own_wish' });
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(0);
    expect(failed(await decideDismissal(w.ctx.admin, { dismissalId, decision: 'approved' }))?.messageKey).toBe('payroll.err.dismissalDecided');
  });

  it('«оставить» долг: остаток переходит в запись «к взысканию» один раз, итог долга прежний; без долга записей нет', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'loan', amount: 3_000_00, comment: 'займ' });
    const { dismissalId } = must(await prepareDismissal(w.ctx.chief, prepare(id, 'leave')));
    must(await decideDismissal(w.ctx.admin, { dismissalId, decision: 'approved' }));
    const collect = (await debtEntries(id)).filter((e) => e.kind === 'to_collect');
    expect(collect).toHaveLength(1);
    expect(collect[0].amountDelta).toBe(3_000_00);
    expect(await withTx((tx) => employeeDebtBalance(tx, id))).toBe(3_000_00);
    expect(failed(await decideDismissal(w.ctx.admin, { dismissalId, decision: 'approved' }))?.messageKey).toBe('payroll.err.dismissalDecided');
    expect((await debtEntries(id)).filter((e) => e.kind === 'to_collect')).toHaveLength(1);
    const clean = await hire('day', 1_500_00, 'Петр Сидоров', '+7 900 111-00-03');
    const second = must(await prepareDismissal(w.ctx.chief, prepare(clean, 'leave')));
    must(await decideDismissal(w.ctx.admin, { dismissalId: second.dismissalId, decision: 'approved' }));
    expect(await debtEntries(clean)).toHaveLength(0);
  });

  it('официальному — строки расчёта; неофициальному строки отказ; отказ учредителя требует причину и оставляет сотрудника', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    const withLines = { ...prepare(id, 'deduct'), finalLines: [{ kind: 'vacation_comp' as const, amount: 5_000_00, reason: 'компенсация' }] };
    expect(failed(await prepareDismissal(w.ctx.chief, withLines))?.messageKey).toBe('payroll.err.finalLinesOfficialOnly');
    const { dismissalId } = must(await prepareDismissal(w.ctx.chief, prepare(id, 'deduct')));
    expect(failed(await decideDismissal(w.ctx.admin, { dismissalId, decision: 'rejected' }))?.code).toBe('VALIDATION');
    expect(must(await decideDismissal(w.ctx.admin, { dismissalId, decision: 'rejected', comment: 'рано' })).status).toBe('rejected');
    const [e] = await getDb().select().from(employees).where(eq(employees.id, id));
    expect(e.status).toBe('active');
  });

  it('действие тревоги «Отключить сотрудника» увольняет общей функцией, причина — код, повтор ничего не меняет', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    const args = { employeeId: id, reason: 'dead_soul' as const, comment: null, idempotencyKey: `dead_soul:${key()}`, date: '2026-12-20' };
    expect(await withTx((tx) => dismissEmployeeInternal(tx, w.ctx.admin, args))).toEqual({ applied: true });
    expect(await withTx((tx) => dismissEmployeeInternal(tx, w.ctx.admin, args))).toEqual({ applied: false });
    const [e] = await getDb().select().from(employees).where(eq(employees.id, id));
    expect(e).toMatchObject({ status: 'dismissed', dismissalReason: 'dead_soul' });
  });
});

describe('целостность выплат и авансов (таск 34, ревью 08 и 19)', () => {
  const RESTRICT = { cause: { code: '23001' } };

  it('база не даёт переписать сумму, сотрудника, канал и денежный документ выплаты; отмена и подпись — один раз и только законным путём', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    await worked(id, 4);
    await fund(50_000_00);
    await approveSheet();
    const paid = must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: MONTH }));
    const { payoutId } = paid.payouts[0];
    const db = getDb();
    for (const patch of [{ amount: 1 }, { employeeId: randomUUID() }, { channel: 'card' as const }, { moneyDocId: randomUUID() }, { month: '2026-11' }]) {
      await expect(db.update(payrollPayouts).set(patch).where(eq(payrollPayouts.id, payoutId))).rejects.toMatchObject(RESTRICT);
    }
    await expect(db.delete(payrollPayouts).where(eq(payrollPayouts.id, payoutId))).rejects.toMatchObject(RESTRICT);
    must(await markSignatureReceived(w.ctx.chief, { payoutId }));
    await expect(db.update(payrollPayouts).set({ signatureReceivedAt: new Date('2026-01-01T00:00:00Z') }).where(eq(payrollPayouts.id, payoutId))).rejects.toMatchObject(RESTRICT);
    must(await cancelPayout(w.ctx.chief, { payoutId, reason: 'ошибка' }));
    await expect(db.update(payrollPayouts).set({ status: 'active' }).where(eq(payrollPayouts.id, payoutId))).rejects.toMatchObject(RESTRICT);
  });

  it('аванс за месяц читается под блокировкой сотрудника и месяца: вторая проверка ждёт первую и видит её выдачу', async () => {
    const employeeId = randomUUID();
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => { release = r; });
    let locked: () => void = () => undefined;
    const lockedFlag = new Promise<void>((r) => { locked = r; });
    const first = withTx(async (tx) => { await monthAdvanceTotal(tx, employeeId, MONTH); locked(); await held; });
    await lockedFlag;
    let finished = false;
    const second = withTx((tx) => monthAdvanceTotal(tx, employeeId, MONTH)).then((v) => { finished = true; return v; });
    await new Promise((r) => setTimeout(r, 400));
    expect(finished).toBe(false);
    release();
    await first;
    expect(await second).toBe(0);
    // другой месяц того же сотрудника не ждёт
    const other = withTx(async (tx) => { await monthAdvanceTotal(tx, employeeId, '2026-11'); });
    await expect(other).resolves.toBeUndefined();
  });
});
