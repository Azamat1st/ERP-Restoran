// D05: как купленное количество строк разложено по задачам. Раскладка пишется в событие документа
// (created / revised, data.taskAllocation); отмена возвращает её задачам, исправление — разницу;
// задача, у которой снова есть остаток, из done возвращается в open (событие reopened).
import { and, desc, eq, inArray } from 'drizzle-orm';
import { documentEvents, purchaseTasks } from '@/db/schema';
import { recordEntityEvent, type Tx } from '@/domain/platform';
import type { Ctx, Id, Qty } from '@/domain/platform/types';
import { isTwinOnReopen, TWIN_TASK_REASON } from './openTask';
import type { lockTasks } from './tasks';
import { taskLeftQty, type TaskRow } from './types';

export type TaskAllocation = { lineNo: number; taskId: Id; qty: Qty }[];
type LockedTask = Awaited<ReturnType<typeof lockTasks>>[number];

export const roundQty = (n: number) => Math.round(n * 1000) / 1000;

export function sumByTask(allocation: TaskAllocation): Map<Id, Qty> {
  const sums = new Map<Id, Qty>();
  for (const a of allocation) sums.set(a.taskId, roundQty((sums.get(a.taskId) ?? 0) + a.qty));
  return sums;
}

/**
 * Количество строки раскладывается на её задачи в порядке их создания; последняя задача строки берёт остаток (перекуп).
 * lineNo — номер строки закупки с 1.
 */
export function allocate(lines: { taskIds?: Id[] | null }[], baseQtys: Qty[],
  tasks: { rows: { id: Id }[]; byId: Record<Id, TaskRow> }): TaskAllocation {
  const left = new Map(tasks.rows.map((t) => [t.id, taskLeftQty(tasks.byId[t.id])]));
  return lines.flatMap((l, i) => {
    const ids = tasks.rows.map((t) => t.id).filter((id) => l.taskIds?.includes(id));
    let rest = baseQtys[i];
    return ids.map((taskId, k) => {
      const take = k === ids.length - 1 ? rest : Math.min(Math.max(0, left.get(taskId) ?? 0), rest);
      rest = roundQty(rest - take);
      left.set(taskId, roundQty((left.get(taskId) ?? 0) - take));
      return { lineNo: i + 1, taskId, qty: take };
    });
  }).filter((a) => a.qty > 0);
}

/** Задачи, которым новая раскладка добавила купленного (после − до > 0): по ним автору заявки уходит «куплено». */
export function grownTasks(before: TaskAllocation, after: TaskAllocation): Id[] {
  const was = sumByTask(before);
  return [...sumByTask(after)].filter(([id, qty]) => roundQty(qty - (was.get(id) ?? 0)) > 0).map(([id]) => id);
}

const isEntry = (a: unknown): a is TaskAllocation[number] => typeof a === 'object' && a !== null
  && typeof (a as { taskId?: unknown }).taskId === 'string' && typeof (a as { qty?: unknown }).qty === 'number';

const allocationOf = (data: unknown): TaskAllocation => {
  const raw = (data as { taskAllocation?: unknown } | null)?.taskAllocation;
  return Array.isArray(raw) ? raw.filter(isEntry) : [];
};
const versionEvents = (documentId: Id) => and(eq(documentEvents.documentId, documentId), inArray(documentEvents.kind, ['created', 'revised']));

/** Раскладка текущей версии: последнее событие created / revised документа. */
export async function readAllocation(tx: Tx, documentId: Id): Promise<TaskAllocation> {
  const [ev] = await tx.select({ data: documentEvents.data }).from(documentEvents).where(versionEvents(documentId))
    .orderBy(desc(documentEvents.id)).limit(1);
  return allocationOf(ev?.data);
}

/** Задачи раскладки документа во всех его версиях: исправление могло убрать задачу из раскладки, а её прежние записи остаются. */
export async function allocationTaskIdsEver(tx: Tx, documentId: Id): Promise<Id[]> {
  const rows = await tx.select({ data: documentEvents.data }).from(documentEvents).where(versionEvents(documentId));
  return [...new Set(rows.flatMap((r) => allocationOf(r.data).map((a) => a.taskId)))];
}

/** Внутренняя: задачам (уже под блокировкой) — разница «после − до»; отменённые задачи не трогаются. */
export async function applyAllocation(tx: Tx, ctx: Ctx, args: { rows: LockedTask[]; before: TaskAllocation; after: TaskAllocation;
  documentId: Id; reopenReason: string }): Promise<void> {
  const was = sumByTask(args.before);
  const now = sumByTask(args.after);
  for (const t of args.rows) {
    const delta = roundQty((now.get(t.id) ?? 0) - (was.get(t.id) ?? 0));
    if (delta === 0 || t.status === 'cancelled') continue;
    const purchased = Math.max(0, roundQty(Number(t.purchasedQty) + delta));
    const done = taskLeftQty({ qty: Number(t.qty), purchasedQty: purchased, shortQty: Number(t.shortQty), waivedQty: Number(t.waivedQty) }) <= 0;
    const reopen = !done && t.status === 'done';
    const twin = reopen && await isTwinOnReopen(tx, t); // «одна открытая задача на товар и точку»: вторая не открывается, а отменяется
    const status = done ? 'done' as const : twin ? 'cancelled' as const : reopen ? 'open' as const : t.status;
    await tx.update(purchaseTasks).set({ purchasedQty: purchased, status,
      closedAt: done ? (t.status === 'done' ? t.closedAt : ctx.now) : twin ? ctx.now : null, ...(reopen ? { takenBy: null } : {}),
      ...(twin ? { cancelReason: TWIN_TASK_REASON } : {}) })
      .where(eq(purchaseTasks.id, t.id));
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: t.id, kind: twin ? 'cancelled' : reopen ? 'reopened' : delta > 0 ? 'purchased' : 'returned',
      fromStatus: t.status, toStatus: status, reason: twin ? TWIN_TASK_REASON : reopen ? args.reopenReason : null,
      data: { documentId: args.documentId, qty: delta } });
  }
}
