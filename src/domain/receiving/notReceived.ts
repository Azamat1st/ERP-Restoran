// Ключ тревоги not_received заказа поставщику (R27): без переносов — `not_received:<docId>`, после переноса — с id переноса.
import { sql } from 'drizzle-orm';
import { autoClose } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';

/**
 * Ключ уникален и среди закрытых тревог — поэтому после переноса в нём id переноса (не дата: перенос X → Y → X дал бы
 * ключ уже закрытой тревоги, и новая просрочка не поднялась бы).
 */
export const notReceivedKey = (documentId: Id, shiftId: Id | null) =>
  (shiftId ? `not_received:${documentId}:${shiftId}` : `not_received:${documentId}`);

/**
 * Внутренняя: закрыть все открытые not_received заказа (приёмка, перенос срока) — с любым ключом шага счёта,
 * в том числе прежнего вида с датой. Тревоги шага накладной (`not_received:invoice:<receiptId>`) не трогает.
 */
export async function closeNotReceived(tx: Tx, ctx: { now: Date }, documentId: Id, reasonKey: string): Promise<void> {
  const base = notReceivedKey(documentId, null);
  const { rows } = await tx.execute<{ dedupe_key: string }>(sql`SELECT a.dedupe_key FROM alerts a
    WHERE a.type = 'not_received' AND a.document_id = ${documentId}::uuid AND a.status IN ('open', 'waiting_explanation')
      AND (a.dedupe_key = ${base} OR a.dedupe_key LIKE ${`${base}:%`})`);
  for (const row of rows) await autoClose(tx, { dedupeKey: row.dedupe_key, reasonKey, at: ctx.now });
}
