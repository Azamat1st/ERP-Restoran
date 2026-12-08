// Зарплатный аванс из главной кассы (M-102) и тревога `payroll_advance_over_limit` (M-74): проверка 50%, ключ тревоги — сотрудник и месяц.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { employees, moneyDocs, moneyMovements } from '@/db/schema';
import { raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { fail } from '@/domain/ledger/failure';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money } from '@/domain/platform/types';
import { addEmployeeDebtInternal } from '../debts';
import { expectedSalary } from '../expected';
import { advanceOverLimitDebtKey, isMonth, locationOfEmployee } from '../shared';
import { assertPayrollMonthOpen } from '../sheet/status';

/** Точка (или `null` — «Офис»), на ведомость которой ложится зарплатный аванс сотрудника за месяц. */
export const sheetLocationOf = (tx: Tx, args: { employeeId: Id; month: string }): Promise<Id | null> => locationOfEmployee(tx, args.employeeId, args.month);

/** Документы выдачи, которые ещё не завершены и не отклонены: движений у них пока нет, но деньги уже обещаны. */
const OPEN_ADVANCE_STATUSES = ['draft', 'awaiting_counterparty', 'awaiting_approval', 'approved'] as const;

/** Пространство advisory-блокировок «выданное сотруднику за месяц» (7002–7005 заняты деньгами, одобрениями и разрешениями). */
const ADVANCE_LOCK_NAMESPACE = 7006;

/**
 * Выдано зарплатных авансов за месяц, копейки: проведённые движения плюс открытые предложения (ждут утверждения),
 * иначе три предложения по 40% до утверждения проходят порог без тревоги. Завершённый документ уже в движениях и второй раз не считается.
 * Читается под блокировкой сотрудника и месяца до конца транзакции: две точки, выдающие аванс одному сотруднику одновременно, идут по очереди
 * и вторая видит первую, а не обе — старую сумму (ревью 08). Порядок: документ → сотрудник-месяц → места движений.
 */
export async function monthAdvanceTotal(tx: Tx, employeeId: Id, month: string): Promise<Money> {
  await tx.execute(sql`select pg_advisory_xact_lock(${ADVANCE_LOCK_NAMESPACE}, hashtext(${`${employeeId}:${month}`}))`);
  const [moved] = await tx.select({ sum: sql<string>`coalesce(sum(-${moneyMovements.amountDelta}), 0)` }).from(moneyMovements)
    .where(and(eq(moneyMovements.employeeId, employeeId), eq(moneyMovements.payrollMonth, month), eq(moneyMovements.flow, 'salary_advance')));
  const [open] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyDocs.amount}), 0)` }).from(moneyDocs)
    .where(and(eq(moneyDocs.employeeId, employeeId), eq(moneyDocs.payrollMonth, month), eq(moneyDocs.type, 'main_cash_issue'), eq(moneyDocs.flow, 'salary_advance'),
      inArray(moneyDocs.status, [...OPEN_ADVANCE_STATUSES])));
  return Number(moved.sum) + Number(open.sum);
}

export type SalaryAdvanceCheck = { locationId: Id | null; legalEntityId: Id | null; over: { limit: Money; total: Money; expected: Money } | null };

/**
 * Внутренняя: сотрудник с карточкой (действующий), месяц ведомости открыт, порог накопительный — выдано за месяц плюс эта выдача.
 * Выше порога без `acknowledged` — VALIDATION `cash.advance.overLimit` (как у аванса в смене).
 */
export async function checkSalaryAdvance(tx: Tx, args: { employeeId: Id; month: string; amount: Money; acknowledged?: boolean }): Promise<SalaryAdvanceCheck> {
  if (!isMonth(args.month)) fail('VALIDATION', 'errors.field.invalid');
  const [employee] = await tx.select().from(employees).where(eq(employees.id, args.employeeId));
  if (!employee || employee.status !== 'active') fail('NOT_FOUND', 'payroll.err.employeeNotFound');
  const locationId = await sheetLocationOf(tx, args);
  await assertPayrollMonthOpen(tx, locationId, args.month);
  const total = (await monthAdvanceTotal(tx, args.employeeId, args.month)) + args.amount;
  const expected = await expectedSalary(tx, args);
  const limit = expected === null ? null : Math.floor((expected * (await getSettings()).thresholds.payrollAdvanceWarnPct) / 100);
  const isOver = limit !== null && expected !== null && total > limit;
  if (isOver && args.acknowledged !== true) fail('VALIDATION', 'cash.advance.overLimit', { employeeId: args.employeeId, month: args.month, limit, total, expected });
  return { locationId, legalEntityId: employee.employment === 'official' ? employee.employerLegalEntityId : null,
    over: isOver ? { limit: limit as Money, total, expected: expected as Money } : null };
}

export const advanceOverLimitKey = (employeeId: Id, month: string): string => `payroll_advance_over_limit:${employeeId}:${month}`;

/** Внутренняя: тревога «аванс выше порога» — одна открытая на сотрудника и месяц; повторное превышение новой не заводит. */
export async function raiseAdvanceOverLimit(tx: Tx, ctx: Ctx, a: { employeeId: Id; month: string; locationId: Id | null; location: string; date: string; amount: Money;
  over: { limit: Money; total: Money; expected: Money } }): Promise<void> {
  const [person] = await tx.select({ fullName: employees.fullName }).from(employees).where(eq(employees.id, a.employeeId));
  await raise(tx, { type: 'payroll_advance_over_limit', dedupeKey: advanceOverLimitKey(a.employeeId, a.month), at: ctx.now, locationId: a.locationId,
    data: { location: a.location, date: a.date, employee: person?.fullName ?? '', employeeId: a.employeeId, month: a.month, amount: a.amount, total: a.over.total,
      limit: a.over.limit, expected: a.over.expected, overAmount: a.over.total - a.over.limit } });
}

/**
 * Кнопка «Удержать»: превышение за месяц считается по проведённому на сейчас и пишется долгом «переплата» один раз на сотрудника и месяц.
 * Ведомость этого месяца вычитает аванс уже без превышения (`advanceOverLimitDebtKey`): оно удерживается долгом из следующей зарплаты.
 */
export async function deductAdvanceOverLimit(tx: Tx, ctx: Ctx, data: Record<string, unknown>): Promise<void> {
  const employeeId = data.employeeId as string | undefined;
  const month = data.month as string | undefined;
  const limit = data.limit as number | undefined;
  if (!employeeId || !month || typeof limit !== 'number') return;
  const over = (await monthAdvanceTotal(tx, employeeId, month)) - limit;
  if (over <= 0) return;
  await addEmployeeDebtInternal(tx, ctx, { employeeId, kind: 'overpayment', amount: over, idempotencyKey: advanceOverLimitDebtKey(employeeId, month), comment: null });
}
