// Остаток и лимит подотчёта: остаток — сумма движений места «подотчёт» закупщика (M.3.2), лимит — личный или из настроек.
import { desc, eq, sql } from 'drizzle-orm';
import { advanceLimits, moneyMovements, moneyPlaces } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { ensurePlace, placeKeyOf } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Id, Money } from '@/domain/platform/types';

export const advancePlace = (tx: Tx, userId: Id, now: Date): Promise<Id> => ensurePlace(tx, { kind: 'advance', userId }, now);

/** Остаток подотчёта закупщика; места ещё нет — 0. Чтение: место не создаётся. */
export async function advanceBalanceOf(tx: Tx, userId: Id): Promise<Money> {
  const [place] = await tx.select({ id: moneyPlaces.id }).from(moneyPlaces).where(eq(moneyPlaces.refKey, placeKeyOf({ kind: 'advance', userId })));
  if (!place) return 0;
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements).where(eq(moneyMovements.placeId, place.id));
  return Number(row.sum);
}

/** Лимит закупщика: последнее значение `advance_limits`, иначе `advanceDefaultLimit`. */
export async function advanceLimitOf(tx: Tx, userId: Id): Promise<Money> {
  const [row] = await tx.select({ limit: advanceLimits.limit }).from(advanceLimits).where(eq(advanceLimits.purchaserUserId, userId))
    .orderBy(desc(advanceLimits.setAt), desc(advanceLimits.id)).limit(1);
  return row ? row.limit : (await getSettings()).thresholds.advanceDefaultLimit;
}
