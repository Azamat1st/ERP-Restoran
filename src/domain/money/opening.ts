// Начальные остатки денег (M-8): один документ на место; второй на то же место — CONFLICT. Долги поставщикам и сотрудникам
// вносят `payables` и `payroll` своими командами (таблицы долгов — их).
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { locations, moneyDocs, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { createMoneyDoc, transitionMoneyDoc } from './docs';
import { ensurePlace } from './places';
import { MONEY_PLACE_KINDS } from './types';

const placeSchema = z.object({ kind: z.enum(MONEY_PLACE_KINDS), locationId: z.uuid().nullish(), userId: z.uuid().nullish(), refId: z.uuid().nullish(), legalEntityId: z.uuid().nullish() });
const openingSchema = z.object({
  idempotencyKey: z.uuid('errors.field.invalid'), place: placeSchema,
  amount: z.number().int('errors.field.invalid').positive('errors.field.invalid').max(Number.MAX_SAFE_INTEGER),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid').nullish(),
});
export type OpeningBalanceInput = z.input<typeof openingSchema>;
export type OpeningBalanceResult = { docId: Id; number: number; placeId: Id };

/** Начальный остаток места денег: документ `opening_balance` и движение `opening`. Гл. бухгалтер и учредитель. */
export async function postOpeningBalance(ctx: Ctx, input: OpeningBalanceInput): Promise<Result<OpeningBalanceResult>> {
  const parsed = openingSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'money.articles.manage')) return err('FORBIDDEN');
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    /** Повтор ключа: тот же документ `replayed`; ключ чужого автора — CONFLICT; ключа нет — `null`. */
    const replay = async () => {
      const [again] = await tx.select({ id: moneyDocs.id, number: moneyDocs.number, to: moneyDocs.toPlaceId, author: moneyDocs.authorUserId })
        .from(moneyDocs).where(eq(moneyDocs.idempotencyKey, s.idempotencyKey));
      if (!again) return null;
      if (again.author !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, data: { docId: again.id, number: again.number, placeId: again.to as Id }, replayed: true };
    };
    const again = await replay();
    if (again) return again;
    if (s.place.locationId && (await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, s.place.locationId))).length === 0) return err('NOT_FOUND', 'money.err.placeNotFound');
    if (s.place.userId && (await tx.select({ id: users.id }).from(users).where(eq(users.id, s.place.userId))).length === 0) return err('NOT_FOUND', 'money.err.placeNotFound');
    const placeId = await ensurePlace(tx, s.place, ctx.now);
    const [taken] = await tx.select({ id: moneyDocs.id }).from(moneyDocs)
      .where(and(eq(moneyDocs.type, 'opening_balance'), eq(moneyDocs.toPlaceId, placeId), ne(moneyDocs.status, 'cancelled')));
    // остаток этого места мог только что внести первый из двух одинаковых запросов: тогда это повтор, а не «остаток уже внесён»
    if (taken) return (await replay()) ?? err('CONFLICT', 'money.err.openingExists', { meta: { docId: taken.id } });
    const doc = await createMoneyDoc(tx, ctx, { type: 'opening_balance', toPlaceId: placeId, amount: s.amount, locationId: s.place.locationId ?? null,
      legalEntityId: s.place.legalEntityId ?? null, businessDate: s.businessDate ?? null, idempotencyKey: s.idempotencyKey });
    // гонка двух одинаковых запросов: документ уже создан и проведён первым — второй его не проводит, а получает повтором
    if (doc.replayed) return { ok: true as const, data: { docId: doc.id, number: doc.number, placeId }, replayed: true };
    await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'done' });
    return ok({ docId: doc.id, number: doc.number, placeId });
  }));
}
