// Точка-источник отгрузки покупателю: выбранная точка («Где я работаю») с правом `sale.create` и типом из SALE_SOURCE_TYPES.
import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { locations } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { SALE_SOURCE_TYPES } from './types';

/** Активная точка-источник команды или null (нет точки, нет права, тип не склад и не Маркет). Админ проходит `can`, поэтому тип — здесь. */
export async function saleSourceOf(ctx: Ctx, tx?: Tx): Promise<{ id: Id; name: string; type: string } | null> {
  const at = ctx.actingLocationId;
  if (!at || !can(ctx.actor, 'sale.create', { locationId: at })) return null;
  const [row] = await (tx ?? getDb()).select({ id: locations.id, name: locations.name, type: locations.type }).from(locations)
    .where(and(eq(locations.id, at), eq(locations.isActive, true), inArray(locations.type, [...SALE_SOURCE_TYPES])));
  return row ?? null;
}
