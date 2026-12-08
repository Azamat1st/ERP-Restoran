// Создание передач: снятие кассы точки (слепой пересчёт), акт приёма менеджера, пересчёт главной кассы учредителем.
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cashTransfers, locations, moneyDocs } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { createMoneyDoc } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { loadPoint, tillBalance } from '../shared';
import { key, kopecks, lockTill, mainPlace, managerPlace, openPickupFrom, placeBalance, transferByDocKey, uuid } from './shared';

export type CreatedTransfer = { docId: Id; number: number; replayed: boolean };
/** Сторона, считавшая слепо, узнаёт книгу и разницу только после записи своего пересчёта. */
export type BlindResult = CreatedTransfer & { counted: Money; expected: Money; diff: Money };

/** Повтор ключа тем же автором у слепого пересчёта (снятие, пересчёт главной кассы): прежний документ и его числа; такого документа нет — `null`. */
async function blindReplay(tx: Tx, ctx: Ctx, idempotencyKey: string): Promise<Result<BlindResult> | null> {
  const again = await transferByDocKey(tx, ctx, idempotencyKey);
  return again ? ok<BlindResult>({ docId: again.docId, number: again.number, replayed: true, counted: again.row.countedBySender ?? 0, expected: again.row.expectedBook ?? 0, diff: again.row.diff ?? 0 }) : null;
}

const pickupSchema = z.object({ idempotencyKey: key, locationId: uuid, counted: kopecks, leftForChange: z.number().int().min(0).max(100_000_000_000).nullish() });

/**
 * Снятие кассы: менеджер кассы насчитал наличные в кассе точки (книги не видел), управляющий точки подтвердит. Деньги — при подтверждении.
 * «Насчитано» — вся касса: с книгой сверяется она. Уносится «насчитано − оставлено на размен»: это сумма документа, размен остаётся в кассе точки.
 */
export async function createCashPickup(ctx: Ctx, input: z.input<typeof pickupSchema>): Promise<Result<BlindResult>> {
  const parsed = pickupSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  const picked = a.counted - (a.leftForChange ?? 0);
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'cash.pickup.create', { locationId: a.locationId })) return err('FORBIDDEN');
    const again = await blindReplay(tx, ctx, a.idempotencyKey);
    if (again) return again;
    const point = await loadPoint(tx, a.locationId);
    if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
    if (picked <= 0) return err('VALIDATION', 'transfers.err.changeOverCounted');
    // касса точки под блокировкой: книга читается после чужого снятия, а второе снятие, пока первое не подтверждено, не создаётся
    const till = await lockTill(tx, a.locationId, ctx.now);
    // второй одинаковый запрос ждал кассу, пока первый записывал снятие: ему — тот же ответ повтором, а не «снятие уже открыто»
    if (await openPickupFrom(tx, till)) return (await blindReplay(tx, ctx, a.idempotencyKey)) ?? err('CONFLICT', 'transfers.err.pickupOpen');
    const expected = await tillBalance(tx, a.locationId, ctx.now);
    const diff = a.counted - expected;
    const created = await createMoneyDoc(tx, ctx, { type: 'cash_pickup', status: 'awaiting_counterparty', locationId: a.locationId,
      fromPlaceId: till, toPlaceId: await managerPlace(tx, ctx.actor.userId, ctx.now),
      amount: picked, idempotencyKey: a.idempotencyKey });
    if (created.replayed) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    await tx.insert(cashTransfers).values({ moneyDocId: created.id, kind: 'pickup', countedBySender: a.counted, expectedBook: expected, diff,
      leftForChange: a.leftForChange ?? null, createdAt: ctx.now });
    // Тревогу о расхождении снятия не поднимаем здесь: сумма раскрыла бы слепому управляющему точки книгу. Её поднимает подтверждение или отказ (confirm.ts).
    return ok<BlindResult>({ docId: created.id, number: created.number, replayed: false, counted: a.counted, expected, diff });
  }));
}

const handoverSchema = z.object({ idempotencyKey: key, amount: kopecks });

/** Акт приёма: менеджер сдаёт деньги в главную кассу; период и «снято по точкам» собираются из его снятий с прошлой сдачи. */
export async function createCashHandover(ctx: Ctx, input: z.input<typeof handoverSchema>): Promise<Result<CreatedTransfer>> {
  const parsed = handoverSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'cash.handover.create')) return err('FORBIDDEN');
    const replay = async () => {
      const again = await transferByDocKey(tx, ctx, a.idempotencyKey);
      return again ? ok<CreatedTransfer>({ docId: again.docId, number: again.number, replayed: true }) : null;
    };
    const again = await replay();
    if (again) return again;
    const from = await managerPlace(tx, ctx.actor.userId, ctx.now);
    if (a.amount > (await placeBalance(tx, from))) return err('VALIDATION', 'transfers.err.overHand');
    const [last] = await tx.select({ at: moneyDocs.confirmedAt }).from(moneyDocs).where(and(eq(moneyDocs.type, 'cash_handover'), eq(moneyDocs.authorUserId, ctx.actor.userId),
      eq(moneyDocs.status, 'done'))).orderBy(desc(moneyDocs.confirmedAt)).limit(1);
    const since = last?.at ?? new Date(0);
    const picks = await tx.select({ locationId: moneyDocs.locationId, name: locations.name, amount: sql<string>`sum(${moneyDocs.amount})` }).from(moneyDocs)
      .innerJoin(locations, eq(locations.id, moneyDocs.locationId)).where(and(eq(moneyDocs.type, 'cash_pickup'), eq(moneyDocs.status, 'done'),
        eq(moneyDocs.toPlaceId, from), gte(moneyDocs.confirmedAt, since))).groupBy(moneyDocs.locationId, locations.name);
    const created = await createMoneyDoc(tx, ctx, { type: 'cash_handover', status: 'awaiting_counterparty', fromPlaceId: from, toPlaceId: await mainPlace(tx, ctx.now),
      amount: a.amount, idempotencyKey: a.idempotencyKey });
    // гонка двух одинаковых запросов: документ уже создан первым — второму тот же акт повтором; ключ занят другим документом — отказ
    if (created.replayed) return (await replay()) ?? fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    await tx.insert(cashTransfers).values({ moneyDocId: created.id, kind: 'handover', countedBySender: a.amount, perLocation: { from: last?.at?.toISOString() ?? null, to: ctx.now.toISOString(),
      locations: picks.map((p) => ({ locationId: p.locationId, name: p.name, amount: Number(p.amount) })) }, createdAt: ctx.now });
    return ok<CreatedTransfer>({ docId: created.id, number: created.number, replayed: false });
  }));
}

const recountSchema = z.object({ idempotencyKey: key, counted: kopecks });

/** Пересчёт главной кассы: учредитель считает слепо; гл. бухгалтер подтверждает, разница сохраняется в `cash_audits`. */
export async function recordCashAudit(ctx: Ctx, input: z.input<typeof recountSchema>): Promise<Result<BlindResult>> {
  const parsed = recountSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'cash.audit.run')) return err('FORBIDDEN');
    const again = await blindReplay(tx, ctx, a.idempotencyKey);
    if (again) return again;
    const place = await mainPlace(tx, ctx.now);
    const book = await placeBalance(tx, place);
    const created = await createMoneyDoc(tx, ctx, { type: 'main_cash_recount', status: 'awaiting_counterparty', toPlaceId: place, amount: a.counted, idempotencyKey: a.idempotencyKey });
    if (created.replayed) return (await blindReplay(tx, ctx, a.idempotencyKey)) ?? fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    await tx.insert(cashTransfers).values({ moneyDocId: created.id, kind: 'recount', countedBySender: a.counted, expectedBook: book, diff: a.counted - book, createdAt: ctx.now });
    return ok<BlindResult>({ docId: created.id, number: created.number, replayed: false, counted: a.counted, expected: book, diff: a.counted - book });
  }));
}

/** Настоящее число для проверки «слепоты» в UI: экран снятия не получает книгу до записи пересчёта. */
export type PickupForm = { locationId: Id; name: string };
export async function getPickupForm(ctx: Ctx, input: { locationId: string }): Promise<Result<PickupForm>> {
  return withTx(async (tx) => {
    if (!can(ctx.actor, 'cash.pickup.create', { locationId: input.locationId })) return err('FORBIDDEN');
    const point = await loadPoint(tx, input.locationId);
    return point ? ok({ locationId: point.id, name: point.name }) : err('NOT_FOUND', 'cash.err.pointNotFound');
  });
}
