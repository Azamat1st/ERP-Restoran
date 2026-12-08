// Правило «одна открытая задача на товар и точку» (§10, история 76). Его читают оба места, где у задачи минимального остатка появляется
// открытый статус: заведение (`minStock.ts`) и возврат выполненной в работу (`allocation.ts`, `shortfall.ts`).
import { and, eq, inArray, ne } from 'drizzle-orm';
import { purchaseTasks } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';

/** Причина отмены задачи минимального остатка, которой незачем возвращаться в работу. */
export const TWIN_TASK_REASON = 'на этот товар и точку уже есть открытая задача';

/** Есть ли на товар и точку открытая задача (любого происхождения), кроме `exceptId`. */
export async function hasOpenTask(tx: Tx, args: { productId: Id; locationId: Id; exceptId?: Id }): Promise<boolean> {
  const [open] = await tx.select({ id: purchaseTasks.id }).from(purchaseTasks).where(and(eq(purchaseTasks.productId, args.productId),
    eq(purchaseTasks.toLocationId, args.locationId), inArray(purchaseTasks.status, ['open', 'in_progress']),
    args.exceptId ? ne(purchaseTasks.id, args.exceptId) : undefined)).limit(1);
  return Boolean(open);
}

/**
 * Выполненная задача минимального остатка возвращается в работу (закупку отменили или исправили, приёмка недосчиталась), а пока товар ехал,
 * остаток уменьшился снова и на товар и точку заведена новая — та считалась от остатка и покрывает всю нужду. Вторая открытая не нужна:
 * вернувшаяся отменяется с причиной `TWIN_TASK_REASON`.
 */
export async function isTwinOnReopen(tx: Tx, t: { id: Id; origin: string; productId: Id; toLocationId: Id }): Promise<boolean> {
  return t.origin === 'min_stock' && hasOpenTask(tx, { productId: t.productId, locationId: t.toLocationId, exceptId: t.id });
}
