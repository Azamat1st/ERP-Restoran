// Увольнение и окончательный расчёт (M-84): гл. бухгалтер готовит, учредитель утверждает. Общая функция `dismissEmployeeInternal` —
// и для утверждённого предложения, и для действия тревоги `dead_soul` (причина — код).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { employeeDismissals, employees, payrollAdjustments } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { recordApproval, requireApproval } from '@/domain/money';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { addEmployeeDebtInternal, employeeDebtBalance } from '../debts';
import { isMonth, locationOfEmployee, monthOf } from '../shared';
import { assertPayrollMonthOpen, resetSheetToDraft } from '../sheet/status';
import { DEBT_DECISIONS, DISMISS_REASONS, FINAL_PAY_KINDS, type DebtDecision, type DismissReason, type FinalPayLine } from './types';

const uuid = z.uuid('errors.field.invalid');
const MAX_KOPECKS = Number.MAX_SAFE_INTEGER;
const REASON_MIN = 3;
const finalLine = z.object({ kind: z.enum(FINAL_PAY_KINDS), amount: z.number().int('errors.field.invalid').positive('errors.field.invalid').max(MAX_KOPECKS), reason: z.string().trim().min(1, 'errors.field.required').max(300) });
const dateText = z.string().refine((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isMonth(d.slice(0, 7)), 'errors.field.invalid');

export type DismissArgs = { dismissalId: Id; employeeId: Id; date: string; reason: DismissReason; debtDecision: DebtDecision; finalLines: readonly FinalPayLine[] };

/**
 * Внутренняя: применяет утверждённое увольнение. Карточка → «уволен» (причина — код), строки окончательного расчёта — корректировки месяца увольнения,
 * решение по долгу: «простить» списывает весь долг, «удержать» остаётся зачётом ведомости, «оставить» переносит остаток в запись «к взысканию» (один раз).
 * Уже уволенный — ничего не делает (`applied: false`).
 */
export async function applyDismissal(tx: Tx, ctx: Ctx, a: DismissArgs): Promise<{ applied: boolean }> {
  const [employee] = await tx.select().from(employees).where(eq(employees.id, a.employeeId)).for('update');
  if (!employee) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
  if (employee.status !== 'active') return { applied: false };
  const month = monthOf(a.date);
  const locationId = await locationOfEmployee(tx, a.employeeId, month);
  if (a.finalLines.length > 0) await assertPayrollMonthOpen(tx, locationId, month);
  for (const [index, line] of a.finalLines.entries()) {
    const [row] = await tx.insert(payrollAdjustments).values({ employeeId: a.employeeId, locationId, month, kind: line.kind, amount: line.amount, reason: line.reason, status: 'active',
      authorUserId: ctx.actor.userId, idempotencyKey: `dismissal:${a.dismissalId}:${index}`, createdAt: ctx.now }).returning({ id: payrollAdjustments.id });
    await recordEntityEvent(tx, ctx, { entity: 'payroll_adjustment', entityId: row.id, kind: 'created', toStatus: 'active' });
  }
  if (a.finalLines.length > 0) await resetSheetToDraft(tx, ctx, locationId, month, 'dismissal');
  if (a.debtDecision === 'forgive') {
    const debt = await employeeDebtBalance(tx, a.employeeId);
    if (debt > 0) await addEmployeeDebtInternal(tx, ctx, { employeeId: a.employeeId, kind: 'write_off', amount: debt, idempotencyKey: `dismissal:${a.dismissalId}:forgive`, comment: null });
  }
  if (a.debtDecision === 'leave') {
    // «к взысканию» — перенос остатка в вид «к взысканию»: списание и такая же запись «к взысканию» (по ключу увольнения), итог долга не меняется
    const debt = await employeeDebtBalance(tx, a.employeeId);
    if (debt > 0) {
      await addEmployeeDebtInternal(tx, ctx, { employeeId: a.employeeId, kind: 'write_off', amount: debt, idempotencyKey: `dismissal:${a.dismissalId}:leave-out`, comment: null });
      await addEmployeeDebtInternal(tx, ctx, { employeeId: a.employeeId, kind: 'to_collect', amount: debt, idempotencyKey: `dismissal:${a.dismissalId}:leave-in`, comment: null });
    }
  }
  await tx.update(employees).set({ status: 'dismissed', dismissedAt: ctx.now, dismissalReason: a.reason }).where(eq(employees.id, a.employeeId));
  await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: a.employeeId, kind: 'dismissed', fromStatus: 'active', toStatus: 'dismissed', reason: a.reason });
  return { applied: true };
}

/** Внутренняя: увольнение без второго шага — действие учредителя в тревоге «мёртвая душа». Одна запись на тревогу; причина — код, окончательного расчёта нет. */
export async function dismissEmployeeInternal(tx: Tx, ctx: Ctx, a: { employeeId: Id; reason: DismissReason; comment?: string | null; idempotencyKey: string; date: string }): Promise<{ applied: boolean }> {
  const [exists] = await tx.select({ id: employeeDismissals.id }).from(employeeDismissals).where(eq(employeeDismissals.idempotencyKey, a.idempotencyKey));
  if (exists) return { applied: false };
  const [row] = await tx.insert(employeeDismissals).values({ employeeId: a.employeeId, dismissalDate: a.date, reasonCode: a.reason, comment: a.comment ?? null, debtDecision: 'leave',
    finalLines: [], status: 'approved', authorUserId: ctx.actor.userId, decidedByUserId: ctx.actor.userId, decidedAt: ctx.now, idempotencyKey: a.idempotencyKey, createdAt: ctx.now })
    .returning({ id: employeeDismissals.id });
  return applyDismissal(tx, ctx, { dismissalId: row.id, employeeId: a.employeeId, date: a.date, reason: a.reason, debtDecision: 'leave', finalLines: [] });
}

const prepareSchema = z.object({
  idempotencyKey: z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid'), employeeId: uuid, date: dateText, reason: z.enum(DISMISS_REASONS),
  comment: z.string().trim().max(500).nullish(), debtDecision: z.enum(DEBT_DECISIONS), finalLines: z.array(finalLine).max(10).default([]),
});

/** Готовит увольнение (гл. бухгалтер): дата, причина-код, решение по долгу, для официального — строки окончательного расчёта. Дальше решает учредитель. */
export async function prepareDismissal(ctx: Ctx, input: z.input<typeof prepareSchema>): Promise<Result<{ dismissalId: Id }>> {
  const parsed = prepareSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'payroll.dismiss.prepare')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [replay] = await tx.select().from(employeeDismissals).where(eq(employeeDismissals.idempotencyKey, a.idempotencyKey));
    if (replay) {
      if (replay.authorUserId !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, replayed: true, data: { dismissalId: replay.id } };
    }
    const [employee] = await tx.select().from(employees).where(eq(employees.id, a.employeeId));
    if (!employee || employee.status !== 'active') fail('NOT_FOUND', 'payroll.err.employeeNotFound');
    if (employee.employment !== 'official' && a.finalLines.length > 0) fail('VALIDATION', 'payroll.err.finalLinesOfficialOnly');
    const dismissals = await tx.select({ status: employeeDismissals.status }).from(employeeDismissals).where(eq(employeeDismissals.employeeId, a.employeeId));
    if (dismissals.some((r) => r.status === 'proposed')) fail('CONFLICT', 'payroll.err.dismissalOpen');
    const [row] = await tx.insert(employeeDismissals).values({ employeeId: a.employeeId, dismissalDate: a.date, reasonCode: a.reason, comment: a.comment ?? null, debtDecision: a.debtDecision,
      finalLines: a.finalLines, status: 'proposed', authorUserId: ctx.actor.userId, idempotencyKey: a.idempotencyKey, createdAt: ctx.now }).returning({ id: employeeDismissals.id });
    await requireApproval(tx, ctx, { subject: 'dismissal', subjectId: row.id, amount: 0, founderMin: Number.MAX_SAFE_INTEGER, steps: ['approve'], data: { employeeId: a.employeeId } });
    await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: a.employeeId, kind: 'dismissal_proposed', reason: a.reason });
    return ok({ dismissalId: row.id });
  }));
}

type DecidedDismissal = { dismissalId: Id; status: 'approved' | 'rejected' };
const decideSchema = z.object({ dismissalId: uuid, decision: z.enum(['approved', 'rejected']), comment: z.string().trim().max(500).nullish() });

/** Решение учредителя: утвердить — карточка «уволен» и строки расчёта попадают в ведомость; отказ — с причиной. Автор своего предложения не решает. */
export async function decideDismissal(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<DecidedDismissal>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'approval.final')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [d] = await tx.select().from(employeeDismissals).where(eq(employeeDismissals.id, a.dismissalId)).for('update');
    if (!d) return err('NOT_FOUND', 'payroll.err.dismissalNotFound');
    if (d.status !== 'proposed') return err('CONFLICT', 'payroll.err.dismissalDecided');
    if (a.decision === 'rejected' && (a.comment?.length ?? 0) < REASON_MIN) return err('VALIDATION', 'payroll.err.reasonShort');
    const state = await recordApproval(tx, ctx, { subject: 'dismissal', subjectId: d.id, step: 'approve', decision: a.decision, comment: a.comment ?? null });
    if (a.decision === 'rejected' || !state.complete) {
      if (a.decision === 'approved') return ok<DecidedDismissal>({ dismissalId: d.id, status: 'approved' });
      await tx.update(employeeDismissals).set({ status: 'rejected', decidedByUserId: ctx.actor.userId, decidedAt: ctx.now }).where(eq(employeeDismissals.id, d.id));
      return ok<DecidedDismissal>({ dismissalId: d.id, status: 'rejected' });
    }
    await tx.update(employeeDismissals).set({ status: 'approved', decidedByUserId: ctx.actor.userId, decidedAt: ctx.now }).where(eq(employeeDismissals.id, d.id));
    await applyDismissal(tx, ctx, { dismissalId: d.id, employeeId: d.employeeId, date: d.dismissalDate, reason: d.reasonCode as DismissReason, debtDecision: d.debtDecision as DebtDecision, finalLines: d.finalLines as FinalPayLine[] });
    return ok<DecidedDismissal>({ dismissalId: d.id, status: 'approved' });
  }));
}

export type OpenDismissal = { dismissalId: Id; date: string; reason: DismissReason; debtDecision: DebtDecision };

/** Предложенное и ещё не решённое увольнение сотрудника — для карточки: гл. бухгалтер видит «ждёт решения», учредитель решает. */
export async function getOpenDismissal(ctx: Ctx, input: { employeeId: Id }): Promise<Result<OpenDismissal | null>> {
  const parsed = z.object({ employeeId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'payroll.dismiss.prepare') && !can(ctx.actor, 'approval.final')) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const [d] = await tx.select().from(employeeDismissals).where(and(eq(employeeDismissals.employeeId, parsed.data.employeeId), eq(employeeDismissals.status, 'proposed')));
    return ok(d ? { dismissalId: d.id, date: d.dismissalDate, reason: d.reasonCode as DismissReason, debtDecision: d.debtDecision as DebtDecision } : null);
  });
}
