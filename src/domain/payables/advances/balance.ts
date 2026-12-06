// Остаток и лимит подотчёта: остаток — сумма движений места «подотчёт» закупщика (M.3.2), лимит — личный или из настроек.
import { and, desc, eq, sql } from 'drizzle-orm';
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

/** Суммы по одному подотчёту: движения места от выдачи до выдачи следующего (часы запросов разные, поэтому окно — по выдаче, а не по «Получил»). */
export async function advanceTotals(tx: Tx, args: { userId: Id; from: Date | null; to: Date | null }): Promise<{ issued: Money; spent: Money; returned: Money }> {
  if (!args.from) return { issued: 0, spent: 0, returned: 0 };
  const [place] = await tx.select({ id: moneyPlaces.id }).from(moneyPlaces).where(eq(moneyPlaces.refKey, placeKeyOf({ kind: 'advance', userId: args.userId })));
  if (!place) return { issued: 0, spent: 0, returned: 0 };
  const inWindow = and(eq(moneyMovements.placeId, place.id), sql`${moneyMovements.at} >= ${args.from}`, args.to ? sql`${moneyMovements.at} < ${args.to}` : undefined);
  const sum = (flows: string[], sign: 1 | -1) => sql<string>`coalesce(sum(${moneyMovements.amountDelta}) FILTER (WHERE ${sql.join(flows.map((f) => sql`${moneyMovements.flow} = ${f}`), sql` OR `)}), 0) * ${sign}`;
  const [r] = await tx.select({ issued: sum(['advance_issue'], 1), spent: sum(['goods_payment', 'debt_payment', 'expense'], -1), returned: sum(['advance_return'], -1) })
    .from(moneyMovements).where(inWindow);
  return { issued: Number(r.issued), spent: Number(r.spent), returned: Number(r.returned) };
}
