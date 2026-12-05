import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { locations } from '@/db/schema';
import type { Actor, Ctx, Id } from '@/domain/platform/types';
import { fixedWorkspaceOf, WORKSPACE_PURCHASER, type Workspace } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NETWORK: Workspace = { kind: 'network' };

/**
 * Ctx команды. Сотрудник всегда в пространстве своей роли (запрос игнорируется), его `actingLocationId` — точка учётки.
 * Учредитель — в проверенном значении cookie `act_as`: id активной точки, `purchaser`, иначе (в том числе `network`) — сеть;
 * `actingLocationId` у него только при выбранной точке. Неактивная или чужая точка → сеть.
 */
export async function buildCtx(actor: Actor, now: Date, requested: Id | typeof WORKSPACE_PURCHASER | 'network' | null): Promise<Ctx> {
  if (actor.role !== 'admin') {
    const fixed = fixedWorkspaceOf(actor.role);
    const workspace: Workspace = fixed ?? (actor.locationId ? { kind: 'location', locationId: actor.locationId } : NETWORK);
    return { actor, now, actingLocationId: actor.locationId, workspace };
  }
  if (requested === WORKSPACE_PURCHASER) return { actor, now, actingLocationId: null, workspace: { kind: 'purchasing' } };
  if (!requested || !UUID.test(requested)) return { actor, now, actingLocationId: null, workspace: NETWORK };
  const [loc] = await getDb().select({ id: locations.id }).from(locations)
    .where(and(eq(locations.id, requested), eq(locations.isActive, true)));
  return loc
    ? { actor, now, actingLocationId: loc.id, workspace: { kind: 'location', locationId: loc.id } }
    : { actor, now, actingLocationId: null, workspace: NETWORK };
}

/** Признак «выполнил админ» для ledger: команду выполняет учётка с ролью admin (автор — админ). */
export function isPerformedByAdmin(ctx: Ctx): boolean {
  return ctx.actor.role === 'admin';
}
