// Ключ тревоги not_received заказа поставщику (R27): без переносов — `not_received:<docId>`, после переноса — с новой датой.
import { sql } from 'drizzle-orm';
import { autoClose } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Id, LocalDate } from '@/domain/platform/types';
import { shiftedDateSql } from '@/domain/purchasing/delaySql';

/** Ключ уникален и среди закрытых тревог — поэтому после переноса в нём дата, иначе новая просрочка не поднялась бы. */
export const notReceivedKey = (documentId: Id, shiftedTo: LocalDate | null) =>
  (shiftedTo ? `not_received:${documentId}:${shiftedTo}` : `not_received:${documentId}`);

/** Внутренняя: закрыть not_received документа с текущим ключом (приёмка, перенос срока). */
export async function closeNotReceived(tx: Tx, ctx: { now: Date }, documentId: Id, reasonKey: string): Promise<void> {
  const { rows } = await tx.execute<{ d: string | null }>(sql`SELECT ${shiftedDateSql(sql`${documentId}::uuid`)} AS d`);
  await autoClose(tx, { dedupeKey: notReceivedKey(documentId, rows[0]?.d ?? null), reasonKey, at: ctx.now });
}
