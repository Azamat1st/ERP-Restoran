// Общее для передач наличных: места менеджера и главной кассы, остаток места, схемы ввода, документ и его строка передачи.
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cashTransfers, moneyDocs, moneyMovements } from '@/db/schema';
import { fail } from '@/domain/ledger/failure';
import { ensurePlace, MONEY_LOCK_NAMESPACE } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money } from '@/domain/platform/types';

export const uuid = z.uuid('errors.field.invalid');
export const key = z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid');
export const kopecks = z.number('errors.field.invalid').int('errors.field.invalid').min(1, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
export const reasonText = z.string().trim().min(3, 'transfers.err.reasonShort').max(500, 'errors.field.invalid');

export type TransferKind = 'pickup' | 'handover' | 'recount';
export type DocRow = typeof moneyDocs.$inferSelect;
export type TransferRow = typeof cashTransfers.$inferSelect;

/** Остаток места по книге: сумма его движений. */
export async function placeBalance(tx: Tx, placeId: Id): Promise<Money> {
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements).where(eq(moneyMovements.placeId, placeId));
  return Number(row.sum);
}

export const managerPlace = (tx: Tx, userId: Id, now: Date) => ensurePlace(tx, { kind: 'manager_cash', userId }, now);
export const mainPlace = (tx: Tx, now: Date) => ensurePlace(tx, { kind: 'main_cash' }, now);

/** Документ передачи с его строкой, под блокировкой документа. */
export async function lockTransfer(tx: Tx, docId: Id): Promise<{ doc: DocRow; row: TransferRow }> {
  const [doc] = await tx.select().from(moneyDocs).where(eq(moneyDocs.id, docId)).for('update');
  if (!doc) fail('NOT_FOUND', 'money.err.docNotFound');
  const [row] = await tx.select().from(cashTransfers).where(eq(cashTransfers.moneyDocId, docId));
  if (!row) fail('NOT_FOUND', 'transfers.err.notTransfer');
  return { doc, row };
}

export async function transferByDocKey(tx: Tx, ctx: Ctx, idempotencyKey: string): Promise<{ docId: Id; number: number; row: TransferRow } | null> {
  const [doc] = await tx.select().from(moneyDocs).where(and(eq(moneyDocs.idempotencyKey, idempotencyKey), eq(moneyDocs.authorUserId, ctx.actor.userId)));
  if (!doc) return null;
  const [row] = await tx.select().from(cashTransfers).where(eq(cashTransfers.moneyDocId, doc.id));
  return row ? { docId: doc.id, number: doc.number, row } : null;
}

/**
 * Блокировка кассы точки на время транзакции: тот же ключ, под которым запись движений блокирует места (`MONEY_LOCK_NAMESPACE`).
 * Два снятия одной кассы идут по очереди и второе видит первое, а не одну и ту же книгу. Порядок: документ (FOR UPDATE) → касса.
 */
export async function lockTill(tx: Tx, locationId: Id, now: Date): Promise<Id> {
  const placeId = await ensurePlace(tx, { kind: 'point_till', locationId }, now);
  await tx.execute(sql`select pg_advisory_xact_lock(${MONEY_LOCK_NAMESPACE}, hashtext(${placeId}))`);
  return placeId;
}

/** Снятие этой кассы, которое уже создано и ждёт подтверждения управляющего: деньги из кассы ещё не ушли, но «выведены» дважды быть не должны. */
export async function openPickupFrom(tx: Tx, tillPlaceId: Id): Promise<Id | null> {
  const [row] = await tx.select({ id: moneyDocs.id }).from(moneyDocs)
    .where(and(eq(moneyDocs.type, 'cash_pickup'), eq(moneyDocs.status, 'awaiting_counterparty'), eq(moneyDocs.fromPlaceId, tillPlaceId))).limit(1);
  return row?.id ?? null;
}
