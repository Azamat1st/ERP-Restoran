// Назначение закупщика учредителем (R24, В6 — мягкое): задача или все открытые задачи заявки; страница назначений.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { purchaseTasks, requestLines } from '@/db/schema';
import { notify } from '@/domain/alerts';
import { activeUsersOfRole } from '@/domain/identity/users';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Result, TaskStatus } from '@/domain/platform/types';
import { lockTasks, queryTasks } from './tasks';
import type { TaskRow } from './types';

const OPEN: TaskStatus[] = ['open', 'in_progress'];
const uuid = z.uuid('errors.field.invalid');
type LockedTask = Awaited<ReturnType<typeof lockTasks>>[number];
export type AssignGroup = { request: { id: Id; number: number; locationName: string; urgent: boolean; neededBy: LocalDate | null } | null; tasks: TaskRow[] };
export type TasksForAssign = { groups: AssignGroup[]; purchasers: { userId: Id; name: string }[] };

const activePurchasers = () => activeUsersOfRole('purchaser');

/** Назначаемый — активная учётка закупщика (null — снять назначение). */
async function purchaserError(userId: Id | null): Promise<Result<never> | null> {
  if (userId === null || (await activePurchasers()).some((p) => p.userId === userId)) return null;
  return err('VALIDATION', 'errors.validation', { fields: { purchaserUserId: 'purchasing.err.notPurchaser' } });
}

/** Внутренняя: задачи (уже под блокировкой) — назначение `to`; «взял» кто угодно, кроме нового назначенного (и при снятии назначения), —
 *  задача снова свободна (решение 1 части C). Возвращает изменённые. */
async function applyAssign(tx: Tx, ctx: Ctx, rows: LockedTask[], to: Id | null): Promise<LockedTask[]> {
  const changed = rows.filter((r) => r.assignedTo !== to);
  for (const row of changed) {
    const release = row.takenBy !== null && row.takenBy !== to;
    await tx.update(purchaseTasks).set({ assignedTo: to, ...(release ? { takenBy: null, status: 'open' as const } : {}) }).where(eq(purchaseTasks.id, row.id));
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: row.id, kind: 'assigned', fromStatus: row.status, toStatus: release ? 'open' : row.status,
      data: { from: row.assignedTo, to } });
  }
  return changed;
}

const notifyAssigned = (tx: Tx, ctx: Ctx, to: Id, first: LockedTask, extra: Record<string, unknown> = {}) =>
  notify(tx, { to: { userIds: [to] }, kind: 'task_new', at: ctx.now, payload: { taskId: first.id, productId: first.productId, urgent: first.urgent, assigned: true, ...extra } });

/** «Назначить» / «Снять назначение» задачи (учредитель). Повтор того же назначения — `changed: false`. */
export async function assignTask(ctx: Ctx, input: { taskId: Id; purchaserUserId: Id | null }): Promise<Result<{ changed: boolean }>> {
  const parsed = z.object({ taskId: uuid, purchaserUserId: uuid.nullable() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'tasks.assign')) return err('FORBIDDEN');
  const to = parsed.data.purchaserUserId;
  return catchFailure(() => withTx(async (tx) => {
    const [row] = await lockTasks(tx, [parsed.data.taskId]);
    if (!row) fail('NOT_FOUND');
    if (!OPEN.includes(row.status)) fail('CONFLICT', 'purchasing.task.closed', { status: row.status });
    const bad = await purchaserError(to);
    if (bad) return bad;
    const changed = await applyAssign(tx, ctx, [row], to);
    if (changed.length > 0 && to) await notifyAssigned(tx, ctx, to, row);
    return ok({ changed: changed.length > 0 });
  }));
}

/** «Назначить заявку»: все открытые задачи заявки одному закупщику, одно уведомление. Открытых нет — CONFLICT noneOpen. */
export async function assignRequestTasks(ctx: Ctx, input: { requestId: Id; purchaserUserId: Id | null }): Promise<Result<{ count: number }>> {
  const parsed = z.object({ requestId: uuid, purchaserUserId: uuid.nullable() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'tasks.assign')) return err('FORBIDDEN');
  const to = parsed.data.purchaserUserId;
  return catchFailure(() => withTx(async (tx) => {
    const ids = await tx.select({ id: purchaseTasks.id }).from(purchaseTasks).innerJoin(requestLines, eq(requestLines.id, purchaseTasks.requestLineId))
      .where(and(eq(requestLines.requestId, parsed.data.requestId), eq(purchaseTasks.origin, 'request'), inArray(purchaseTasks.status, OPEN)));
    const rows = (await lockTasks(tx, ids.map((r) => r.id))).filter((r) => OPEN.includes(r.status));
    if (rows.length === 0) fail('CONFLICT', 'purchasing.task.noneOpen');
    const bad = await purchaserError(to);
    if (bad) return bad;
    const changed = await applyAssign(tx, ctx, rows, to);
    if (changed.length > 0 && to) await notifyAssigned(tx, ctx, to, changed[0], { requestId: parsed.data.requestId, count: changed.length });
    return ok({ count: rows.length });
  }));
}

/** Страница назначений (учредитель, гл. бухгалтер — только чтение): открытые задачи по заявкам, «Без заявки» последней; активные закупщики. */
export async function listTasksForAssign(ctx: Ctx): Promise<Result<TasksForAssign>> {
  if (!can(ctx.actor, 'tasks.overview')) return err('FORBIDDEN');
  const [tasks, refs, purchasers] = await Promise.all([queryTasks(OPEN), getDb().execute(sql`
    SELECT t.id::text AS task_id, r.id::text AS id, r.number, r.urgent, r.needed_by::text AS needed_by, l.name AS location_name
    FROM purchase_tasks t JOIN request_lines rl ON rl.id = t.request_line_id JOIN requests r ON r.id = rl.request_id JOIN locations l ON l.id = r.location_id
    WHERE t.status IN ('open', 'in_progress')`), activePurchasers()]);
  const byTask = new Map((refs.rows as Record<string, unknown>[]).map((r) => [String(r.task_id),
    { id: String(r.id), number: Number(r.number), urgent: Boolean(r.urgent), locationName: String(r.location_name),
      neededBy: (r.needed_by as LocalDate | null) ?? null }]));
  const groups = new Map<string, AssignGroup>();
  for (const task of tasks) {
    const request = byTask.get(task.id) ?? null;
    const key = request?.id ?? '';
    if (!groups.has(key)) groups.set(key, { request, tasks: [] });
    groups.get(key)!.tasks.push(task);
  }
  const order = (g: AssignGroup) => (g.request ? [0, g.request.urgent ? 0 : 1, g.request.number] : [1, 0, 0]);
  const sorted = [...groups.values()].sort((a, b) => order(a).reduce((d, v, i) => d || v - order(b)[i], 0));
  return ok({ groups: sorted, purchasers });
}
