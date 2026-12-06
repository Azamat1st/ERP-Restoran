import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { locations, minStock, products } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Qty, Result } from '@/domain/platform/types';
import { fieldError, forbidden, uuid } from './common';
import { recordChange } from './internal';
import { MIN_STOCK_LOCATION_TYPES, type MinStockRow } from './types';
import { qtyError } from './units';

/** Пара «товар × склад или цех» → количество; null — не следим (§6). */
export async function setMinStock(ctx: Ctx, input: { productId: Id; locationId: Id; minQty: Qty | null }): Promise<Result<void>> {
  if (!can(ctx.actor, 'min_stock.set')) return forbidden();
  const parsed = z.object({ productId: uuid, locationId: uuid, minQty: z.number('errors.field.number').nullable() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { productId, locationId, minQty } = parsed.data;
  return withTx(async (tx) => {
    const [product] = await tx.select().from(products).where(eq(products.id, productId));
    if (!product) return err('NOT_FOUND');
    const [loc] = await tx.select().from(locations).where(eq(locations.id, locationId));
    if (!loc || !MIN_STOCK_LOCATION_TYPES.includes(loc.type)) return fieldError('locationId', 'catalog.minStock.locationType');
    if (minQty !== null) {
      const messageKey = qtyError(minQty, product.baseUnit);
      if (messageKey) return fieldError('minQty', messageKey);
    }
    const key = and(eq(minStock.productId, productId), eq(minStock.locationId, locationId));
    const [before] = await tx.select().from(minStock).where(key);
    if (minQty === null) await tx.delete(minStock).where(key);
    else await tx.insert(minStock).values({ productId, locationId, minQty }).onConflictDoUpdate({ target: [minStock.productId, minStock.locationId], set: { minQty } });
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'min_stock', entityId: `${productId}:${locationId}`, action: 'set',
      before: before ? { minQty: before.minQty } : null, after: minQty === null ? null : { minQty } });
    return ok(undefined);
  });
}

/** Админ и закупщик — любые точки; приёмщики и менеджер — только своя. */
export async function listMinStock(ctx: Ctx, input: { locationId?: Id }): Promise<Result<MinStockRow[]>> {
  const parsed = z.object({ locationId: uuid.optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  let locationId = parsed.data.locationId;
  if (!can(ctx.actor, 'min_stock.set')) {
    locationId ??= ctx.actingLocationId ?? undefined;
    if (!can(ctx.actor, 'balances.view', { locationId })) return forbidden();
  }
  const query = getDb().select({ productId: minStock.productId, locationId: minStock.locationId, minQty: minStock.minQty }).from(minStock);
  return ok(await (locationId ? query.where(eq(minStock.locationId, locationId)) : query));
}
