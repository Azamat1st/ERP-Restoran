// Премия, доплата, штраф, удержание, отпускные… (M-75): с основанием; ниже порога действует сразу, выше — гл. бухгалтер → учредитель.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { payrollAdjustments } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { recordApproval, requireApproval } from '@/domain/money';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { assignmentAt, assignmentsOf, isMonth } from '../shared';
import { payrollView } from '../view';
import { employees } from '@/db/schema';
import { ADJUSTMENT_KINDS, MANAGER_ADJUSTMENT_KINDS, type AdjustmentKind, type AdjustmentStatus } from './types';
import { assertPayrollMonthOpen, resetSheetToDraft } from './status';

const MAX_KOPECKS = Number.MAX_SAFE_INTEGER;

const addSchema = z.object({
  idempotencyKey: z.uuid('errors.field.invalid'), employeeId: z.uuid('errors.field.invalid'), month: z.string().refine(isMonth, 'errors.field.invalid'),
  kind: z.enum(ADJUSTMENT_KINDS), amount: z.number().int('errors.field.invalid').min(-MAX_KOPECKS).max(MAX_KOPECKS),
  reason: z.string().trim().min(1, 'errors.field.required').max(500),
});

async function activate(tx: Tx, ctx: Ctx, id: Id, locationId: Id | null, month: string, reason: string, from: AdjustmentStatus): Promise<void> {
  await tx.update(payrollAdjustments).set({ status: 'active' }).where(eq(payrollAdjustments.id, id));
  await recordEntityEvent(tx, ctx, { entity: 'payroll_adjustment', entityId: id, kind: 'activated', fromStatus: from, toStatus: 'active' });
  await resetSheetToDraft(tx, ctx, locationId, month, reason);
}

/**
 * Предложить корректировку начислений. Управляющий — только своей точки и только премия, доплата, штраф, удержание; закрытый месяц — CONFLICT.
 * Повтор ключа тем же автором — прежняя запись (`replayed`). Действующая корректировка возвращает проверенную ведомость в «Черновик» с причиной.
 */
export async function addAdjustment(ctx: Ctx, input: z.input<typeof addSchema>): Promise<Result<{ adjustmentId: Id; status: AdjustmentStatus }>> {
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if ((s.kind === 'correction' ? s.amount === 0 : s.amount <= 0)) return err('VALIDATION', 'payroll.err.amount');
  const founderMin = (await getSettings()).thresholds.payrollAdjustFounderMin;
  return catchFailure(() => withTx(async (tx) => {
    const [replay] = await tx.select().from(payrollAdjustments).where(eq(payrollAdjustments.idempotencyKey, s.idempotencyKey));
    if (replay) {
      if (replay.authorUserId !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, data: { adjustmentId: replay.id, status: replay.status }, replayed: true };
    }
    const [emp] = await tx.select().from(employees).where(eq(employees.id, s.employeeId));
    if (!emp) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
    const at = assignmentAt((await assignmentsOf(tx, [emp.id])).get(emp.id) ?? [], s.month);
    if (!at) fail('VALIDATION', 'payroll.err.employeeNotAssigned');
    const locationId = at.locationId;
    const allowed = can(ctx.actor, 'payroll.adjust.create', { locationId: locationId ?? undefined })
      && payrollView(ctx.actor, { employment: emp.employment, employerLegalEntityId: emp.employerLegalEntityId, locationId }) !== null
      && (ctx.actor.role !== 'point_manager' || MANAGER_ADJUSTMENT_KINDS.includes(s.kind as AdjustmentKind));
    if (!allowed) fail('FORBIDDEN');
    await assertPayrollMonthOpen(tx, locationId, s.month);
    const [row] = await tx.insert(payrollAdjustments).values({ employeeId: emp.id, locationId, month: s.month, kind: s.kind, amount: s.amount, reason: s.reason,
      status: 'pending', authorUserId: ctx.actor.userId, idempotencyKey: s.idempotencyKey, createdAt: ctx.now }).returning();
    await recordEntityEvent(tx, ctx, { entity: 'payroll_adjustment', entityId: row.id, kind: 'created', toStatus: 'pending', reason: s.reason });
    if (Math.abs(s.amount) < founderMin) {
      await activate(tx, ctx, row.id, locationId, s.month, s.reason, 'pending');
      return ok({ adjustmentId: row.id, status: 'active' as AdjustmentStatus });
    }
    await requireApproval(tx, ctx, { subject: 'payroll_adjustment', subjectId: row.id, amount: Math.abs(s.amount), founderMin });
    return ok({ adjustmentId: row.id, status: 'pending' as AdjustmentStatus });
  }));
}

const decideSchema = z.object({ adjustmentId: z.uuid('errors.field.invalid'), step: z.enum(['check', 'approve']), decision: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(500).optional() });

/** Шаг утверждения корректировки выше порога: «проверить» — гл. бухгалтер, «утвердить» — учредитель (правила шагов — ядро денег). */
export async function decideAdjustment(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<{ status: AdjustmentStatus }>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [row] = await tx.select().from(payrollAdjustments).where(eq(payrollAdjustments.id, s.adjustmentId)).for('update');
    if (!row) fail('NOT_FOUND');
    if (row.status !== 'pending') fail('CONFLICT', 'money.err.approvalClosed');
    const state = await recordApproval(tx, ctx, { subject: 'payroll_adjustment', subjectId: row.id, step: s.step, decision: s.decision, comment: s.comment ?? null, locationId: row.locationId });
    if (state.rejected) {
      await tx.update(payrollAdjustments).set({ status: 'rejected' }).where(eq(payrollAdjustments.id, row.id));
      await recordEntityEvent(tx, ctx, { entity: 'payroll_adjustment', entityId: row.id, kind: 'rejected', fromStatus: 'pending', toStatus: 'rejected', reason: s.comment ?? null });
      return ok({ status: 'rejected' as AdjustmentStatus });
    }
    if (state.complete) { await activate(tx, ctx, row.id, row.locationId, row.month, row.reason, 'pending'); return ok({ status: 'active' as AdjustmentStatus }); }
    return ok({ status: 'pending' as AdjustmentStatus });
  }));
}
