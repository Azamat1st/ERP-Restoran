// R29 (решение 2 части C): недостача приёмки закупки возвращается в «осталось купить» задач. Зовёт только receiving.reconcile —
// единственная точка, через которую проходят подтверждение, пересчёт, исправление и накладная; пишется только разница с прежним.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { documents, entityEvents, purchaseTasks } from '@/db/schema';
import { notify } from '@/domain/alerts';
import { recordEntityEvent, type Tx } from '@/domain/platform';
import type { Ctx, Id, Qty } from '@/domain/platform/types';
import { allocationTaskIdsEver, readAllocation, roundQty, type TaskAllocation } from './allocation';
import { isTwinOnReopen, TWIN_TASK_REASON } from './openTask';
import { lockTasks } from './tasks';
import { taskLeftQty } from './types';

type LockedTask = Awaited<ReturnType<typeof lockTasks>>[number];

/**
 * Прежняя недостача по паре (задача, документ): последнее событие receipt_shortfall задачи с этим documentId.
 * Ищется только у задач раскладки документа (всех её версий) — выборка не растёт с историей чужих задач.
 */
async function previousShortfall(tx: Tx, documentId: Id): Promise<Map<Id, Qty>> {
  const taskIds = await allocationTaskIdsEver(tx, documentId);
  if (taskIds.length === 0) return new Map();
  const rows = await tx.select({ taskId: entityEvents.entityId, data: entityEvents.data }).from(entityEvents)
    .where(and(eq(entityEvents.entity, 'task'), eq(entityEvents.kind, 'receipt_shortfall'), inArray(entityEvents.entityId, taskIds),
      sql`${entityEvents.data}->>'documentId' = ${documentId}`))
    .orderBy(desc(entityEvents.id));
  const out = new Map<Id, Qty>();
  for (const r of rows) if (!out.has(r.taskId)) out.set(r.taskId, Number((r.data as { qty?: number } | null)?.qty ?? 0));
  return out;
}

/**
 * Недостача товара = max(0, разложено по задачам − принято); раскладывается с конца раскладки (последней задаче доставался перекуп),
 * каждой — не больше её доли. Чистая.
 */
export function shortfallByTask(allocation: TaskAllocation, productOf: Map<Id, Id>, receivedByProduct: Map<Id, Qty>): Map<Id, Qty> {
  const shares = new Map<Id, Map<Id, Qty>>();
  for (const a of allocation) {
    const product = productOf.get(a.taskId);
    if (!product) continue;
    const byTask = shares.get(product) ?? new Map<Id, Qty>();
    byTask.set(a.taskId, roundQty((byTask.get(a.taskId) ?? 0) + a.qty));
    shares.set(product, byTask);
  }
  const out = new Map<Id, Qty>();
  for (const [product, byTask] of shares) {
    const allocated = roundQty([...byTask.values()].reduce((s, q) => s + q, 0));
    let rest = Math.max(0, roundQty(allocated - (receivedByProduct.get(product) ?? 0)));
    for (const [taskId, share] of [...byTask].reverse()) {
      const take = Math.min(share, rest);
      rest = roundQty(rest - take);
      out.set(taskId, take);
    }
  }
  return out;
}

async function applyShortfall(tx: Tx, ctx: Ctx, t: LockedTask, documentId: Id, qty: Qty, delta: Qty): Promise<void> {
  const shortQty = Math.max(0, roundQty(Number(t.shortQty) + delta));
  const left = taskLeftQty({ qty: Number(t.qty), purchasedQty: Number(t.purchasedQty), shortQty, waivedQty: Number(t.waivedQty) });
  // Отменённые и закрытые «Не докупать» заново не открываются — только копят недостачу.
  const frozen = t.status === 'cancelled' || Number(t.waivedQty) > 0;
  const reopen = !frozen && left > 0 && t.status === 'done';
  const twin = reopen && await isTwinOnReopen(tx, t); // «одна открытая задача на товар и точку»: вторая не открывается, а отменяется
  const close = !frozen && left <= 0 && (t.status === 'open' || t.status === 'in_progress');
  const status = twin ? 'cancelled' as const : reopen ? 'open' as const : close ? 'done' as const : t.status;
  await tx.update(purchaseTasks).set({ shortQty, status, ...(reopen ? { takenBy: null, closedAt: null } : {}), ...(close ? { closedAt: ctx.now } : {}),
    ...(twin ? { closedAt: ctx.now, cancelReason: TWIN_TASK_REASON } : {}) })
    .where(eq(purchaseTasks.id, t.id));
  await recordEntityEvent(tx, ctx, { entity: 'task', entityId: t.id, kind: 'receipt_shortfall', fromStatus: t.status, toStatus: status,
    data: { documentId, qty, delta } });
  if (!reopen) return;
  if (twin) {
    await recordEntityEvent(tx, ctx, { entity: 'task', entityId: t.id, kind: 'cancelled', fromStatus: 'done', toStatus: 'cancelled', reason: TWIN_TASK_REASON,
      data: { documentId, qty: delta } });
    return;
  }
  await recordEntityEvent(tx, ctx, { entity: 'task', entityId: t.id, kind: 'reopened', fromStatus: 'done', toStatus: 'open', reason: 'receipt_shortfall',
    data: { documentId, qty: delta } });
  // Назначение остаётся: уведомление назначенному, иначе всем закупщикам — как у новой задачи (createTasks).
  await notify(tx, { to: t.assignedTo ? { userIds: [t.assignedTo] } : { roles: ['purchaser'] }, kind: 'task_new', at: ctx.now,
    payload: { taskId: t.id, productId: t.productId, urgent: t.urgent, ...(t.assignedTo ? { assigned: true } : {}) } });
}

/**
 * Внутренняя (receiving.reconcile, последним шагом): недостача закупки → short_qty её задач. Не закупка — ничего.
 * Пересчёт, исправление и накладная зовут её снова: пишется только разница с прежним значением пары (задача, документ),
 * поэтому повторная сверка не задваивает недостачу, а вернувшийся товар снимает её. Блокировки: документ (держит reconcile) → задачи.
 */
export async function syncReceiptShortfall(tx: Tx, ctx: Ctx, args: { incomingDocumentId: Id; receivedByProduct: Map<Id, Qty> }): Promise<void> {
  const [doc] = await tx.select({ type: documents.type }).from(documents).where(eq(documents.id, args.incomingDocumentId));
  if (doc?.type !== 'purchase') return;
  const allocation = await readAllocation(tx, args.incomingDocumentId);
  const before = await previousShortfall(tx, args.incomingDocumentId);
  const taskIds = [...new Set([...allocation.map((a) => a.taskId), ...before.keys()])];
  const rows = await lockTasks(tx, taskIds);
  const now = shortfallByTask(allocation, new Map(rows.map((t) => [t.id, t.productId])), args.receivedByProduct);
  for (const t of rows) {
    const qty = now.get(t.id) ?? 0;
    const delta = roundQty(qty - (before.get(t.id) ?? 0));
    if (delta !== 0) await applyShortfall(tx, ctx, t, args.incomingDocumentId, qty, delta);
  }
}
