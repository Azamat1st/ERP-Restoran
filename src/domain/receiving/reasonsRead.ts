// R31: чтение причин расхождения приёмки — последнее событие reason_set среди всех её расхождений (пересчёт заменяет расхождение, причины остаются).
import { and, desc, eq, inArray } from 'drizzle-orm';
import { discrepancies, entityEvents } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { DISCREPANCY_REASONS, type DiscrepancyReason, type DiscrepancyReasons } from './types';

type Stored = { lines?: { productId?: unknown; reasonCode?: unknown }[]; comment?: unknown };
const isReason = (v: unknown): v is DiscrepancyReason => (DISCREPANCY_REASONS as readonly unknown[]).includes(v);

export async function latestReasons(tx: Tx, receiptId: Id): Promise<DiscrepancyReasons | null> {
  const ids = tx.select({ id: discrepancies.id }).from(discrepancies).where(eq(discrepancies.receiptId, receiptId));
  const [ev] = await tx.select({ data: entityEvents.data }).from(entityEvents)
    .where(and(eq(entityEvents.entity, 'discrepancy'), eq(entityEvents.kind, 'reason_set'), inArray(entityEvents.entityId, ids)))
    .orderBy(desc(entityEvents.id)).limit(1);
  if (!ev) return null;
  const data = (ev.data ?? {}) as Stored;
  const lines: Record<Id, DiscrepancyReason> = {};
  for (const l of data.lines ?? []) if (typeof l.productId === 'string' && isReason(l.reasonCode)) lines[l.productId] = l.reasonCode;
  return { lines, comment: typeof data.comment === 'string' && data.comment !== '' ? data.comment : null };
}
