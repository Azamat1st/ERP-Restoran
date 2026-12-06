// Закрытие тревоги `manager_cash_held`: когда у менеджера не осталось денег сверх лимита или старше срока — акт приёма и часовая проверка делают это одним правилом.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { alerts } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { handoverStateOf } from './read';

/** Закрывает открытые `manager_cash_held` менеджера, если сдавать больше нечего. Вернёт true, если сдавать уже не нужно. */
export async function closeHeldIfCleared(tx: Tx, userId: Id, now: Date): Promise<boolean> {
  const state = await handoverStateOf(tx, userId, now);
  if (state.due) return false;
  const open = await tx.select({ key: alerts.dedupeKey }).from(alerts).where(and(eq(alerts.type, 'manager_cash_held'), sql`${alerts.data}->>'userId' = ${userId}`,
    inArray(alerts.status, ['open', 'waiting_explanation'])));
  for (const o of open) await autoClose(tx, { dedupeKey: o.key, reasonKey: 'transfers.alert.handedOver', at: now });
  return true;
}
