import { can } from '@/domain/identity';
import { workspaceKindOf, type WorkspaceKind } from '@/domain/identity/types';
import type { CexKind, Ctx, LocationType } from '@/domain/platform/types';
import { NAV_ITEMS, type NavRecord } from './registry';

/** Пункт виден ⇔ роль в списке пункта и `can()` разрешает его право в области пространства (учредитель проходит право всегда). */
export function isNavAllowed(ctx: Ctx, record: NavRecord): boolean {
  const { role } = ctx.actor;
  if (record.roles && !record.roles.includes(role)) return false;
  if (!record.perm) return true;
  return can(ctx.actor, record.perm, { locationId: ctx.actingLocationId ?? undefined });
}

/**
 * Что видит человек в своём пространстве: вид пространства, id разрешённых пунктов и вид цеха. Меню строит `navFor` из этого.
 * Пункт с `cexKind` разрешён только в цехе того же вида (без вида места — нигде).
 */
export function navForCtx(ctx: Ctx, locationType: LocationType | null, cexKind: CexKind | null = null)
  : { kind: WorkspaceKind; allowed: string[]; cexKind: CexKind | null } {
  const kind = workspaceKindOf(ctx.workspace ?? { kind: 'network' }, locationType);
  const placeKind = locationType === 'cex' ? cexKind : null;
  const fitsPlace = (r: NavRecord) => !r.cexKind || r.cexKind === placeKind;
  return { kind, allowed: NAV_ITEMS.filter((r) => fitsPlace(r) && isNavAllowed(ctx, r)).map((r) => r.id), cexKind: placeKind };
}
