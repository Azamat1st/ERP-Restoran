// Окно пересчёта (§9, D06) — одно правило приёмки: по нему слепнут и таблица сверки, и вид входящего документа (ledger.isBlindFor).
// Файл не импортирует ledger: его берёт ledger/access.ts, и цикл модулей здесь недопустим.
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { documentEvents, documents } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import type { Tx } from '@/domain/platform';
import type { DocStatus, DocType, Id } from '@/domain/platform/types';

type DocRow = typeof documents.$inferSelect;

/** Что нужно правилу: приёмка входящего, разошлась ли сверка, был ли пересчёт, «сейчас» и часовой пояс бизнеса. */
export type RecountWindowState = {
  receipt: Pick<DocRow, 'createdAt' | 'status'>;
  discrepancy: boolean;
  recounted: boolean;
  now: Date;
  timeZone: string;
};

/** День по часовому поясу бизнеса: «2026-12-04». */
export const localDate = (d: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);

/**
 * Пересчёт доступен: сверка готова и разошлась, пересчёта не было, тот же день бизнеса — пока так, принимающая сторона не видит,
 * сколько ожидалось и заказано (§9, D06). До накладной окна нет: шаг «Накладная» сам показывает заказанное подсказкой (§9).
 */
export function isRecountWindowOpen(s: RecountWindowState | null | undefined): boolean {
  if (!s || s.recounted || s.receipt.status !== 'done' || !s.discrepancy) return false;
  return localDate(s.receipt.createdAt, s.timeZone) === localDate(s.now, s.timeZone);
}

/** Последняя неотменённая приёмка входящего документа. */
export async function latestReceiptFor(tx: Tx, incomingId: Id): Promise<DocRow | null> {
  const [row] = await tx.select().from(documents)
    .where(and(eq(documents.type, 'receipt'), eq(documents.sourceDocumentId, incomingId), ne(documents.status, 'cancelled')))
    .orderBy(desc(documents.createdAt)).limit(1);
  return row ?? null;
}

/** Пересчёт уже был: событие версии приёмки с меткой recount; возвращает его ключ. */
export async function recountKey(tx: Tx, receiptId: Id): Promise<string | null> {
  const [row] = await tx.select({ key: sql<string | null>`${documentEvents.data}->>'recountKey'` }).from(documentEvents)
    .where(and(eq(documentEvents.documentId, receiptId), eq(documentEvents.kind, 'revised'), sql`${documentEvents.data}->>'recount' = 'true'`)).limit(1);
  return row ? (row.key ?? '') : null;
}

const INCOMING: DocType[] = ['purchase', 'transfer'];
const ACCEPTED: DocStatus[] = ['received', 'received_with_discrepancy'];

/** Состояние окна для принятого входящего (закупка, отгрузка); у остальных документов окна нет — null. */
export async function recountWindowFor(tx: Tx, incoming: Pick<DocRow, 'id' | 'type' | 'status'>, now: Date): Promise<RecountWindowState | null> {
  if (!INCOMING.includes(incoming.type) || !ACCEPTED.includes(incoming.status)) return null;
  const receipt = await latestReceiptFor(tx, incoming.id);
  if (!receipt) return null;
  const [recounted, settings] = await Promise.all([recountKey(tx, receipt.id), getSettings()]);
  return { receipt, discrepancy: incoming.status === 'received_with_discrepancy', recounted: recounted !== null, now, timeZone: settings.timezone };
}
