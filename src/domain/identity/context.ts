import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { locations } from '@/db/schema';
import type { Actor, Ctx, Id } from '@/domain/platform/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ctx команды: у сотрудника actingLocationId — всегда точка учётки (запрос игнорируется);
 * у админа — выбранная в «Работать за точку» активная точка или null.
 */
export async function buildCtx(actor: Actor, now: Date, requestedActingLocationId: Id | null): Promise<Ctx> {
  if (actor.role !== 'admin') return { actor, now, actingLocationId: actor.locationId };
  if (!requestedActingLocationId || !UUID.test(requestedActingLocationId)) return { actor, now, actingLocationId: null };
  const [loc] = await getDb().select({ id: locations.id }).from(locations)
    .where(and(eq(locations.id, requestedActingLocationId), eq(locations.isActive, true)));
  return { actor, now, actingLocationId: loc?.id ?? null };
}

/** Признак «выполнил админ» для ledger: команду выполняет учётка с ролью admin (автор — админ). */
export function isPerformedByAdmin(ctx: Ctx): boolean {
  return ctx.actor.role === 'admin';
}
