// Корректировки, ждущие шага утверждения (M-75): список для экрана «Проверка месяца» и источника «Задач» payroll.sheet.
import { and, desc, eq } from 'drizzle-orm';
import { employees, payrollAdjustments } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { approvalState, approvalVacancy } from '@/domain/money';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import type { AdjustmentKind } from './types';

export type PendingAdjustment = {
  adjustmentId: Id; employeeId: Id; fullName: string; locationId: Id | null; month: string; kind: AdjustmentKind; amount: number; reason: string;
  /** Текущий шаг: проверка гл. бухгалтера или утверждение учредителя. */
  step: 'check' | 'approve';
  /** Шаг под `can()` у этого человека (автор своих шагов не делает; пустующую роль замещает учредитель). */
  canDecide: boolean;
};

/** Ждущие корректировки (месяц — если задан): только гл. бухгалтер и учредитель. */
export async function listPendingAdjustments(ctx: Ctx, month?: string): Promise<Result<PendingAdjustment[]>> {
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return err('FORBIDDEN');
  return withTx(async (tx) => {
    const rows = await tx.select({ a: payrollAdjustments, fullName: employees.fullName }).from(payrollAdjustments)
      .innerJoin(employees, eq(employees.id, payrollAdjustments.employeeId))
      .where(month ? and(eq(payrollAdjustments.status, 'pending'), eq(payrollAdjustments.month, month)) : eq(payrollAdjustments.status, 'pending'))
      .orderBy(desc(payrollAdjustments.createdAt));
    const states = await approvalState(tx, 'payroll_adjustment', rows.map((r) => r.a.id));
    const vacancy = await approvalVacancy(tx, ctx.actor);
    const out: PendingAdjustment[] = [];
    for (const { a, fullName } of rows) {
      const state = states.get(a.id);
      if (!state?.next || (state.next !== 'check' && state.next !== 'approve')) continue;
      const perm = state.next === 'check' ? 'approval.check' : 'approval.final';
      const standIn = state.next === 'check' && vacancy.chiefVacant && ctx.actor.role === 'admin' && a.authorUserId !== ctx.actor.userId;
      out.push({ adjustmentId: a.id, employeeId: a.employeeId, fullName, locationId: a.locationId, month: a.month, kind: a.kind, amount: a.amount, reason: a.reason,
        step: state.next, canDecide: can(ctx.actor, perm, { authorUserId: a.authorUserId }) || standIn });
    }
    return ok(out);
  });
}
