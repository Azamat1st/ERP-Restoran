// «Перенести срок» заказа поставщику (R27): причина из списка, новая дата или «пока неизвестна»; запись — только вставка в delivery_delays.
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { deliveryDelays, documents, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { canSee } from '@/domain/ledger/access';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import { localDateIn } from '@/domain/platform/businessDay';
import type { Ctx, Id, LocalDate, Result } from '@/domain/platform/types';
import { closeNotReceived } from '@/domain/receiving/notReceived';
import { AWAITING_RECEIPT_STATUSES } from '@/domain/reports/awaiting';
import { promisedDateSql } from './delaySql';
import { isAuthorOrFounder } from './owner';
import { DELAY_REASONS, type DelayReason, type DeliveryDates } from './types';

const uuid = z.uuid('errors.field.invalid');
const schema = z.object({ idempotencyKey: uuid, documentId: uuid, newPromisedDate: z.iso.date('errors.field.invalid').nullable(),
  reasonCode: z.enum(DELAY_REASONS, 'errors.field.invalid'), reasonText: z.string().trim().max(500).nullish() });
export type ReportDeliveryDelayInput = { idempotencyKey: string; documentId: Id; newPromisedDate: LocalDate | null; reasonCode: DelayReason;
  reasonText?: string | null };
const invalid = (fields: Record<string, string>) => err('VALIDATION', 'errors.validation', { fields });

async function replayDelay(tx: Tx, ctx: Ctx, key: string): Promise<Result<{ delayId: Id }> | null> {
  const [found] = await tx.select({ id: deliveryDelays.id, author: deliveryDelays.authorUserId }).from(deliveryDelays).where(eq(deliveryDelays.idempotencyKey, key));
  if (!found) return null;
  if (found.author !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { ok: true, data: { delayId: found.id }, replayed: true };
}

/** Автор заказа или учредитель (как у исправления закупки); только заказ поставщику до приёмки. Новая дата закрывает not_received. */
export async function reportDeliveryDelay(ctx: Ctx, input: ReportDeliveryDelayInput): Promise<Result<{ delayId: Id }>> {
  if (!can(ctx.actor, 'purchase.create')) return err('FORBIDDEN');
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const d = parsed.data;
  const reasonText = d.reasonText || null;
  if (d.reasonCode === 'other' && !reasonText) return invalid({ reasonText: 'errors.field.required' });
  const today = localDateIn(ctx.now, (await getSettings()).timezone);
  return catchFailure(() => withTx(async (tx) => {
    const [doc] = await tx.select({ id: documents.id, type: documents.type, kind: documents.kind, status: documents.status, author: documents.authorUserId,
      deliveryDate: documents.deliveryDate }).from(documents).where(eq(documents.id, d.documentId)).for('update');
    if (!doc) fail('NOT_FOUND');
    // Повтор — под блокировкой заказа: второе нажатие ждёт первое и видит его запись, а не «та же дата».
    const replayed = await replayDelay(tx, ctx, d.idempotencyKey);
    if (replayed) return replayed;
    if (!isAuthorOrFounder(ctx.actor, doc.author)) return err('FORBIDDEN');
    const awaiting = (AWAITING_RECEIPT_STATUSES as readonly string[]).includes(doc.status);
    if (doc.type !== 'purchase' || doc.kind !== 'supplier_order' || !awaiting || !doc.deliveryDate) return err('CONFLICT', 'purchasing.err.delayClosed');
    const { rows } = await tx.execute<{ d: string }>(sql`SELECT ${promisedDateSql(sql`${doc.id}::uuid`)} AS d`);
    const current = rows[0]?.d ?? doc.deliveryDate;
    if (d.newPromisedDate === null && current >= today) return invalid({ newPromisedDate: 'purchasing.err.delayDateRequired' });
    if (d.newPromisedDate !== null && (d.newPromisedDate < today || d.newPromisedDate === current)) return invalid({ newPromisedDate: 'purchasing.err.delayDate' });
    if (d.newPromisedDate) await closeNotReceived(tx, ctx, doc.id, 'purchasing.alert.deliveryShifted');
    const [row] = await tx.insert(deliveryDelays).values({ documentId: doc.id, previousDate: current, promisedDate: d.newPromisedDate, reasonCode: d.reasonCode,
      reasonText, authorUserId: ctx.actor.userId, createdAt: ctx.now, idempotencyKey: d.idempotencyKey })
      .onConflictDoNothing({ target: deliveryDelays.idempotencyKey }).returning({ id: deliveryDelays.id });
    if (!row) return (await replayDelay(tx, ctx, d.idempotencyKey))!;
    return ok({ delayId: row.id });
  }));
}

/** Блок «Сроки» карточки заказа поставщику: действующая дата, просрочка, история переносов; кнопка — автор и учредитель до приёмки.
 *  Видят те, кто видит документ (даты не нарушают слепоту приёмки). Не заказ поставщику — `null`. */
export async function getDeliveryDates(ctx: Ctx, input: { documentId: Id }): Promise<Result<DeliveryDates | null>> {
  const parsed = z.object({ documentId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const db = getDb();
  const [doc] = await db.select().from(documents).where(eq(documents.id, parsed.data.documentId));
  if (!doc) return err('NOT_FOUND');
  if (!canSee(ctx.actor, doc)) return err('FORBIDDEN');
  if (doc.type !== 'purchase' || doc.kind !== 'supplier_order' || !doc.deliveryDate) return ok(null);
  const [{ rows }, delays, settings] = await Promise.all([
    db.execute<{ d: string | null }>(sql`SELECT ${promisedDateSql(sql`${doc.id}::uuid`)} AS d`),
    db.select({ fromDate: deliveryDelays.previousDate, toDate: deliveryDelays.promisedDate, reasonCode: deliveryDelays.reasonCode, reasonText: deliveryDelays.reasonText,
      authorName: users.fullName, at: deliveryDelays.createdAt }).from(deliveryDelays).innerJoin(users, eq(users.id, deliveryDelays.authorUserId))
      .where(eq(deliveryDelays.documentId, doc.id)).orderBy(asc(deliveryDelays.createdAt), asc(deliveryDelays.id)),
    getSettings(),
  ]);
  const promisedDate = rows[0]?.d ?? doc.deliveryDate;
  const awaiting = (AWAITING_RECEIPT_STATUSES as readonly string[]).includes(doc.status);
  const mine = isAuthorOrFounder(ctx.actor, doc.authorUserId);
  return ok({ promisedDate, overdue: awaiting && promisedDate < localDateIn(ctx.now, settings.timezone),
    delays: delays.map((r) => ({ ...r, reasonCode: r.reasonCode as DelayReason, at: r.at.toISOString() })),
    canShift: awaiting && mine && can(ctx.actor, 'purchase.create') });
}
