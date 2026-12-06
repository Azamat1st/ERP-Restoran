// Задачи закупщику (§8): создать (внутренняя), список всем закупщикам, взять / отпустить, отмена админом, списание купленного.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { purchaseTasks, requestLines } from '@/db/schema';
import { notify } from '@/domain/alerts';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import { TASK_STATUSES, type Ctx, type Id, type Qty, type Result, type SysCtx, type TaskStatus } from '@/domain/platform/types';
import { roundQty } from './allocation';
import { taskCoveredQty, taskLeftQty, type TaskOrigin, type TaskRow } from './types';

const uuid = z.uuid('errors.field.invalid');
const OPEN: TaskStatus[] = ['open', 'in_progress'];
type TaskDraft = { productId: Id; qty: Qty; toLocationId: Id; origin: TaskOrigin; requestLineId?: Id | null; urgent?: boolean; urgentReason?: string | null };

/** Внутренняя: новые задачи «открыта»; закупщикам — уведомление (срочная — с пометкой). */
export async function createTasks(tx: Tx, ctx: Ctx | SysCtx, drafts: TaskDraft[]): Promise<Id[]> {
  if (drafts.length === 0) return [];
  const rows = await tx.insert(purchaseTasks).values(drafts.map((d) => ({ productId: d.productId, qty: d.qty, toLocationId: d.toLocationId,
    origin: d.origin, requestLineId: d.requestLineId ?? null, urgent: d.urgent ?? false, urgentReason: d.urgentReason ?? null,
    status: 'open' as const, createdAt: ctx.now }))).returning({ id: purchaseTasks.id });
  for (const [i, r] of rows.entries()) {
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: r.id, kind: 'created', toStatus: 'open' });
    await notify(tx, { to: { roles: ['purchaser'] }, kind: 'task_new', payload: { taskId: r.id, productId: drafts[i].productId, urgent: drafts[i].urgent ?? false }, at: ctx.now });
  }
  return rows.map((r) => r.id);
}

/**
 * Задачи по статусам (по умолчанию открытые и в работе): назначенные мне (meId) первыми, затем срочные, затем старые.
 * hideAssignedToOthers — без задач, назначенных другому (данные формы закупки: «купить выбранные» их не берёт).
 */
export async function queryTasks(statuses: TaskStatus[], opts: { ids?: Id[]; meId?: Id; hideAssignedToOthers?: boolean } = {}): Promise<TaskRow[]> {
  const { ids, meId } = opts;
  const mine = meId ? sql`(t.assigned_to IS NOT DISTINCT FROM ${meId}::uuid) DESC,` : sql``;
  const res = await getDb().execute(sql`
    SELECT t.id::text AS id, t.product_id::text AS product_id, p.name AS product_name, t.qty::float8 AS qty, t.purchased_qty::float8 AS purchased_qty,
      t.short_qty::float8 AS short_qty, t.waived_qty::float8 AS waived_qty,
      t.to_location_id::text AS to_location_id, l.name AS to_location_name, t.origin, r.number AS request_number, r.needed_by::text AS needed_by, t.urgent, t.urgent_reason,
      t.status, t.taken_by::text AS taken_by, u.full_name AS taken_by_name, t.assigned_to::text AS assigned_to, ua.full_name AS assigned_to_name, t.created_at
    FROM purchase_tasks t JOIN products p ON p.id = t.product_id JOIN locations l ON l.id = t.to_location_id
    LEFT JOIN users u ON u.id = t.taken_by LEFT JOIN users ua ON ua.id = t.assigned_to
    LEFT JOIN request_lines rl ON rl.id = t.request_line_id LEFT JOIN requests r ON r.id = rl.request_id
    WHERE t.status IN (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})
      ${ids ? sql`AND t.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
      ${opts.hideAssignedToOthers && meId ? sql`AND (t.assigned_to IS NULL OR t.assigned_to = ${meId}::uuid)` : sql``}
    ORDER BY ${mine} t.urgent DESC, r.needed_by NULLS LAST, t.created_at, t.id`);
  return (res.rows as Record<string, unknown>[]).map((r) => {
    const counts = { qty: Number(r.qty), purchasedQty: Number(r.purchased_qty), shortQty: Number(r.short_qty), waivedQty: Number(r.waived_qty) };
    return { id: String(r.id), productId: String(r.product_id), productName: String(r.product_name), ...counts, leftQty: taskLeftQty(counts),
      toLocationId: String(r.to_location_id), toLocationName: String(r.to_location_name),
      origin: r.origin as TaskOrigin, requestNumber: r.request_number === null ? null : Number(r.request_number),
      neededBy: (r.needed_by as string | null) ?? null, urgent: Boolean(r.urgent),
      urgentReason: (r.urgent_reason as string | null) ?? null, status: r.status as TaskStatus,
      takenBy: r.taken_by ? { userId: String(r.taken_by), name: String(r.taken_by_name ?? '') } : null,
      assignedTo: r.assigned_to ? { userId: String(r.assigned_to), name: String(r.assigned_to_name ?? '') } : null,
      createdAt: new Date(r.created_at as string).toISOString() };
  });
}

export async function listTasks(ctx: Ctx, input: { status?: TaskStatus[] }): Promise<Result<TaskRow[]>> {
  if (!can(ctx.actor, 'tasks.work')) return err('FORBIDDEN');
  const parsed = z.object({ status: z.array(z.enum(TASK_STATUSES)).max(4).optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  return ok(await queryTasks(parsed.data.status?.length ? parsed.data.status : OPEN));
}

async function lockTask(tx: Tx, taskId: Id) {
  const [row] = await tx.select().from(purchaseTasks).where(eq(purchaseTasks.id, taskId)).for('update');
  if (!row) fail('NOT_FOUND');
  return row;
}

/** Внутренняя: задачи строк под блокировкой (закупка из задач). */
export async function lockTasks(tx: Tx, taskIds: Id[]) {
  if (taskIds.length === 0) return [];
  return tx.select().from(purchaseTasks).where(inArray(purchaseTasks.id, taskIds)).orderBy(purchaseTasks.createdAt, purchaseTasks.id).for('update');
}

async function setTask(ctx: Ctx, input: { taskId: Id; reason?: string }, change: (row: Awaited<ReturnType<typeof lockTask>>) =>
  { status: TaskStatus; takenBy?: Id | null; cancelReason?: string; closedAt?: Date; kind: string }): Promise<Result<void>> {
  return catchFailure(() => withTx(async (tx) => {
    const row = await lockTask(tx, input.taskId);
    if (!OPEN.includes(row.status)) fail('CONFLICT', 'purchasing.task.closed', { status: row.status });
    const { kind, ...patch } = change(row);
    await tx.update(purchaseTasks).set(patch).where(eq(purchaseTasks.id, row.id));
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: row.id, kind, fromStatus: row.status, toStatus: patch.status, reason: input.reason ?? null });
    return ok(undefined);
  }));
}

const taskIdSchema = z.object({ taskId: uuid });

/** «Взять»: «в работе у …»; взятую другим — CONFLICT {by}. */
export async function takeTask(ctx: Ctx, input: { taskId: Id }): Promise<Result<void>> {
  if (!can(ctx.actor, 'tasks.work')) return err('FORBIDDEN');
  const parsed = taskIdSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return setTask(ctx, parsed.data, (row) => {
    if (row.assignedTo && row.assignedTo !== ctx.actor.userId) fail('CONFLICT', 'purchasing.task.assignedToOther', { to: row.assignedTo });
    if (row.takenBy && row.takenBy !== ctx.actor.userId) fail('CONFLICT', 'purchasing.task.takenByOther', { by: row.takenBy });
    return { status: 'in_progress', takenBy: ctx.actor.userId, kind: 'taken' };
  });
}

/** «Отпустить»: только взявший (или админ). */
export async function releaseTask(ctx: Ctx, input: { taskId: Id }): Promise<Result<void>> {
  if (!can(ctx.actor, 'tasks.work')) return err('FORBIDDEN');
  const parsed = taskIdSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return setTask(ctx, parsed.data, (row) => {
    if (row.takenBy !== ctx.actor.userId && ctx.actor.role !== 'admin') fail('CONFLICT', 'purchasing.task.notYours');
    return { status: 'open', takenBy: null, kind: 'released' };
  });
}

/**
 * «Не докупать» (R30): остаток задачи закрывается, задача — «выполнена», событие remainder_closed. Только если по ней что-то куплено
 * (куплено − недостача > 0): некупленное снимает отмена учредителя. Назначенную или взятую другим — CONFLICT.
 */
export async function closeTaskRemainder(ctx: Ctx, input: { taskId: Id; reason: string }): Promise<Result<{ waived: Qty }>> {
  if (!can(ctx.actor, 'tasks.work')) return err('FORBIDDEN');
  const parsed = z.object({ taskId: uuid, reason: z.string().trim().min(1, 'errors.field.required').max(200, 'errors.field.tooLong') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const me = ctx.actor.userId;
  return catchFailure(() => withTx(async (tx) => {
    const row = await lockTask(tx, parsed.data.taskId);
    if (!OPEN.includes(row.status)) fail('CONFLICT', 'purchasing.task.closed', { status: row.status });
    if (row.assignedTo && row.assignedTo !== me) fail('CONFLICT', 'purchasing.task.assignedToOther', { to: row.assignedTo });
    if (row.takenBy && row.takenBy !== me) fail('CONFLICT', 'purchasing.task.takenByOther', { by: row.takenBy });
    if (taskCoveredQty({ purchasedQty: Number(row.purchasedQty), shortQty: Number(row.shortQty) }) <= 0) fail('CONFLICT', 'purchasing.task.nothingBought');
    const left = taskLeftQty({ qty: Number(row.qty), purchasedQty: Number(row.purchasedQty), shortQty: Number(row.shortQty), waivedQty: Number(row.waivedQty) });
    await tx.update(purchaseTasks).set({ waivedQty: roundQty(Number(row.waivedQty) + left), status: 'done', closedAt: ctx.now }).where(eq(purchaseTasks.id, row.id));
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: row.id, kind: 'remainder_closed', fromStatus: row.status, toStatus: 'done',
      reason: parsed.data.reason, data: { qty: left, reason: parsed.data.reason } });
    return ok({ waived: left });
  }));
}

/** Отмена задачи — админ, с причиной. */
export async function cancelTask(ctx: Ctx, input: { taskId: Id; reason: string }): Promise<Result<void>> {
  if (ctx.actor.role !== 'admin' || !can(ctx.actor, 'tasks.cancel')) return err('FORBIDDEN');
  const parsed = z.object({ taskId: uuid, reason: z.string().trim().min(1, 'errors.field.required').max(500) }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return setTask(ctx, parsed.data, () =>
    ({ status: 'cancelled', cancelReason: parsed.data.reason, closedAt: ctx.now, kind: 'cancelled' }));
}

/**
 * Внутренняя (movement: отмена заявки и «Закрыть остаток»): открытые и взятые задачи строк заявки — «отменена» с причиной и событием.
 * Купленные (done) и уже отменённые не трогаются; lineIds — только эти строки заявки. Блокировка: строка заявки уже у вызывающего, затем задачи.
 */
export async function cancelTasksForRequestLines(tx: Tx, ctx: Ctx, args: { requestId: Id; lineIds?: Id[]; reason: string }): Promise<number> {
  if (args.lineIds && args.lineIds.length === 0) return 0;
  const lines = tx.select({ id: requestLines.id }).from(requestLines).where(and(eq(requestLines.requestId, args.requestId),
    args.lineIds ? inArray(requestLines.id, args.lineIds) : undefined));
  const rows = await tx.select().from(purchaseTasks).where(and(inArray(purchaseTasks.requestLineId, lines), inArray(purchaseTasks.status, OPEN)))
    .orderBy(purchaseTasks.createdAt, purchaseTasks.id).for('update');
  for (const row of rows) {
    await tx.update(purchaseTasks).set({ status: 'cancelled', cancelReason: args.reason, closedAt: ctx.now }).where(eq(purchaseTasks.id, row.id));
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: row.id, kind: 'cancelled', fromStatus: row.status, toStatus: 'cancelled', reason: args.reason });
  }
  return rows.length;
}
