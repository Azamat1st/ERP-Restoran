// Повтор исправления после приёмки (§7): ключ лежит в событии версии (`revised`, data.correctionKey) — как ключ пересчёта.
import { and, eq, sql } from 'drizzle-orm';
import { documentEvents } from '@/db/schema';
import { fail } from '@/domain/ledger';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';

/** Форма открыта на другой версии документа: «Документ уже изменён — обновите страницу» (§7, одновременность). */
export const STALE_REVISION = 'receiving.err.staleRevision';

/** Звать после блокировки документа: тот же ключ того же человека на том же документе — номер прежней версии; иначе ключ занят — CONFLICT. */
export async function correctionReplay(tx: Tx, ctx: Ctx, documentId: Id, key: string): Promise<{ revision: number } | null> {
  const [row] = await tx.select({ documentId: documentEvents.documentId, actor: documentEvents.actorUserId,
    revision: sql<string | null>`${documentEvents.data}->>'revision'` }).from(documentEvents)
    .where(and(eq(documentEvents.kind, 'revised'), sql`${documentEvents.data}->>'correctionKey' = ${key}`)).limit(1);
  if (!row) return null;
  if (row.actor !== ctx.actor.userId || row.documentId !== documentId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { revision: Number(row.revision) };
}
