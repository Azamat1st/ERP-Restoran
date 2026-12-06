// «Где деньги» (M-62, доменная часть): остатки мест на дату, по видам; сумма мест = «Наши деньги». Область — `moneyScope`.
import { and, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { moneyMovements, moneyPlaces } from '@/db/schema';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { moneyScope, type MoneyScope } from './scope';
import { MONEY_PLACE_KINDS, type MoneyPlaceKind } from './types';

export type WherePlace = { placeId: Id; kind: MoneyPlaceKind; balance: Money; locationId: Id | null; userId: Id | null; refId: Id | null; legalEntityId: Id | null };
export type WhereGroup = { kind: MoneyPlaceKind; total: Money; places: WherePlace[] };
export type WhereMoney = { asOf: string; total: Money; groups: WhereGroup[] };

const inputSchema = z.object({ asOf: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'errors.field.invalid').nullish() });

/** Какие места видит область; пустой список = ни одного (не «все»). */
function scopeFilter(scope: MoneyScope, actorUserId: Id): SQL | undefined {
  if ('all' in scope) return undefined;
  if ('locationIds' in scope) {
    const own = scope.cashOnly ? sql`or (${moneyPlaces.kind} = 'manager_cash' and ${moneyPlaces.userId} = ${actorUserId})` : sql``;
    const tills = scope.locationIds.length > 0 ? sql`${moneyPlaces.locationId} in (${sql.join(scope.locationIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`;
    return sql`((${moneyPlaces.kind} in ('point_till', 'transit_encashment') and ${tills}) ${own})`;
  }
  if ('legalEntityIds' in scope) {
    // бух. по ИП (`officialOnly`): только счета своих ИП — касс и точек с отметкой ИП он не видит
    return scope.legalEntityIds.length > 0 ? and(eq(moneyPlaces.kind, 'bank_account'), inArray(moneyPlaces.legalEntityId, [...scope.legalEntityIds])) : sql`false`;
  }
  return and(eq(moneyPlaces.kind, 'advance'), eq(moneyPlaces.userId, scope.ownAdvance));
}

/** Остатки мест на момент `asOf` (по умолчанию сейчас) в области читающего. Без денег по роли — FORBIDDEN. */
export async function getWhereMoney(ctx: Ctx, input: z.input<typeof inputSchema> = {}): Promise<Result<WhereMoney>> {
  const parsed = inputSchema.safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const scope = moneyScope(ctx.actor);
  if (!scope) return err('FORBIDDEN');
  const asOf = parsed.data.asOf ? new Date(parsed.data.asOf) : ctx.now;
  return withTx(async (tx) => {
    const balance = sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)`;
    const rows = await tx.select({ placeId: moneyPlaces.id, kind: moneyPlaces.kind, locationId: moneyPlaces.locationId, userId: moneyPlaces.userId,
      refId: moneyPlaces.refId, legalEntityId: moneyPlaces.legalEntityId, balance })
      .from(moneyPlaces).leftJoin(moneyMovements, and(eq(moneyMovements.placeId, moneyPlaces.id), lte(moneyMovements.at, asOf)))
      .where(scopeFilter(scope, ctx.actor.userId)).groupBy(moneyPlaces.id).orderBy(moneyPlaces.createdAt, moneyPlaces.id);
    const groups = MONEY_PLACE_KINDS.map((kind): WhereGroup => {
      const places = rows.filter((r) => r.kind === kind).map((r) => ({ ...r, balance: Number(r.balance) }));
      return { kind, total: places.reduce((sum, p) => sum + p.balance, 0), places };
    }).filter((g) => g.places.length > 0);
    return ok({ asOf: asOf.toISOString(), total: groups.reduce((sum, g) => sum + g.total, 0), groups });
  });
}
