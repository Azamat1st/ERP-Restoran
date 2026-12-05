import { can } from '@/domain/identity';
import { listEmployeeRequests, type RequestRow } from '@/domain/payroll';
import type { RequestDecision } from '@/domain/payroll/types';
import type { Ctx } from '@/domain/platform/types';
import type { RequestItem } from './RequestList';

/** Кнопки по роли и шагу заявки: показ решает `can()`, домен всё равно проверит и откажет (экран только прячет). */
function decisionsFor(ctx: Ctx, r: RequestRow): RequestDecision[] {
  const scope = { authorUserId: r.authorUserId };
  const mayCheck = can(ctx.actor, 'approval.check', scope);
  const mayApprove = can(ctx.actor, 'approval.final', scope) || (ctx.actor.role === 'admin' && r.authorUserId === ctx.actor.userId);
  const out: RequestDecision[] = [];
  if (r.status === 'submitted' && mayCheck) out.push('check');
  if (r.status === 'checked' && mayApprove) out.push('approve');
  if ((r.status === 'submitted' || r.status === 'checked') && mayCheck) out.push('return', 'reject');
  return out;
}

/** Открытые заявки и возвращённые автору — для списка «Заявки». */
export async function loadRequestItems(ctx: Ctx): Promise<RequestItem[]> {
  const res = await listEmployeeRequests(ctx, { status: ['submitted', 'checked', 'returned'] });
  if (!res.ok) return [];
  return res.data.map((r) => ({ id: r.id, kind: r.kind, status: r.status, employeeId: r.employeeId, employeeName: r.employeeName, comment: r.comment, roleVacant: r.roleVacant,
    decisions: decisionsFor(ctx, r), canResubmit: r.status === 'returned' && r.authorUserId === ctx.actor.userId }));
}
