import { can } from '@/domain/identity';
import { workspaceKindOf, type WorkspaceKind } from '@/domain/identity/types';
import type { Ctx, LocationType } from '@/domain/platform/types';
import { NAV_ITEMS, type NavRecord } from './registry';

/** Пункт виден ⇔ роль в списке пункта и `can()` разрешает его право в области пространства (учредитель проходит право всегда). */
export function isNavAllowed(ctx: Ctx, record: NavRecord): boolean {
  const { role } = ctx.actor;
  if (record.roles && !record.roles.includes(role)) return false;
  if (!record.perm) return true;
  return can(ctx.actor, record.perm, { locationId: ctx.actingLocationId ?? undefined });
}

/** Что видит человек в своём пространстве: вид пространства и id разрешённых пунктов. Меню строит `navFor` из этого. */
export function navForCtx(ctx: Ctx, locationType: LocationType | null): { kind: WorkspaceKind; allowed: string[] } {
  const kind = workspaceKindOf(ctx.workspace ?? { kind: 'network' }, locationType);
  return { kind, allowed: NAV_ITEMS.filter((r) => isNavAllowed(ctx, r)).map((r) => r.id) };
}
