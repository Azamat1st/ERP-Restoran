// Срок приёмки (история 53): фоновая проверка раз в 5 минут — одна тревога not_received на документ.
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { documents } from '@/db/schema';
import { autoClose, notify, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog/settings';
import type { Tx } from '@/domain/platform';
import type { Id, SysCtx } from '@/domain/platform/types';
import { toLocationSql } from '@/domain/ledger/access';
import { AWAITING_RECEIPT_STATUSES, AWAITING_RECEIPT_TYPES } from '@/domain/reports/awaiting';
import { shiftedDateSql } from '@/domain/purchasing/delaySql';
import { dueSql } from './awaiting';
import { notReceivedKey } from './notReceived';

const MS_PER_HOUR = 3_600_000;
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

async function raiseOverdue(tx: Tx, sys: SysCtx, a: { dedupeKey: string; documentId: Id; number: number; authorUserId: Id; locationId: Id | null;
  dueAt: Date; stage: 'count' | 'invoice' }): Promise<number> {
  const { created } = await raise(tx, { type: 'not_received', dedupeKey: a.dedupeKey, at: sys.now, locationId: a.locationId, documentId: a.documentId,
    data: { dueAt: a.dueAt.toISOString(), stage: a.stage } });
  if (!created) return 0;
  const payload = { documentId: a.documentId, number: a.number, stage: a.stage };
  await notify(tx, { to: { userIds: [a.authorUserId] }, kind: 'receipt_overdue', payload, at: sys.now });
  if (a.locationId) await notify(tx, { to: { locationId: a.locationId }, kind: 'receipt_overdue', payload, at: sys.now });
  return 1;
}

/** Внутренняя (registerJob): не принято в срок или не внесена накладная; отменённые закрываются сами. */
export async function runOverdueCheck(tx: Tx, sys: SysCtx): Promise<{ raised: number }> {
  const s = await getSettings();
  const hours = s.thresholds.receiveDeadlineHours;
  const due = dueSql(s.timezone, hours);
  const late = await tx.select({ id: documents.id, number: documents.number, author: documents.authorUserId, dest: sql<string | null>`${toLocationSql()}`, due,
    shifted: shiftedDateSql(sql`${documents.id}`) })
    .from(documents).where(and(inArray(documents.status, [...AWAITING_RECEIPT_STATUSES]), inArray(documents.type, [...AWAITING_RECEIPT_TYPES]),
      sql`${due} < ${sys.now.toISOString()}::timestamptz`));
  let raised = 0;
  for (const d of late) {
    raised += await raiseOverdue(tx, sys, { dedupeKey: notReceivedKey(d.id, d.shifted), documentId: d.id, number: d.number, authorUserId: d.author,
      locationId: d.dest, dueAt: toDate(d.due), stage: 'count' });
  }
  const invoiceLimit = new Date(sys.now.getTime() - hours * MS_PER_HOUR);
  const waiting = await tx.select({ id: documents.id, source: documents.sourceDocumentId, loc: documents.locationId, createdAt: documents.createdAt })
    .from(documents).where(and(eq(documents.type, 'receipt'), eq(documents.status, 'awaiting_invoice'), lt(documents.createdAt, invoiceLimit)));
  for (const r of waiting) {
    const [src] = await tx.select({ number: documents.number, author: documents.authorUserId }).from(documents).where(eq(documents.id, r.source!));
    raised += await raiseOverdue(tx, sys, { dedupeKey: `not_received:invoice:${r.id}`, documentId: r.source!, number: src.number, authorUserId: src.author,
      locationId: r.loc, dueAt: new Date(r.createdAt.getTime() + hours * MS_PER_HOUR), stage: 'invoice' });
  }
  const cancelled = await tx.execute(sql`SELECT a.dedupe_key FROM alerts a JOIN documents d ON d.id = a.document_id
    WHERE a.type = 'not_received' AND a.status IN ('open', 'waiting_explanation') AND d.status = 'cancelled'`);
  for (const row of cancelled.rows as { dedupe_key: string }[]) {
    await autoClose(tx, { dedupeKey: row.dedupe_key, reasonKey: 'receiving.alert.cancelled', at: sys.now });
  }
  return { raised };
}
