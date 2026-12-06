import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { locations } from '@/db/schema';
import type { Ctx } from '@/domain/platform/types';
import { LOCATION_TYPES } from '@/domain/platform/types';
import { WORKSPACE_NETWORK, WORKSPACE_PURCHASER, type WorkspaceOption } from './types';

/** Типы точек, у которых есть своё пространство. */
const PLACE_TYPES = LOCATION_TYPES;

/**
 * Места для переключателя. Учредителю — сеть, активные точки и закупки; сотруднику — одно его место (без выбора).
 * Название точки — как в справочнике; названия сети и закупок подставляет веб-слой (словарь).
 */
export async function listWorkspaces(ctx: Ctx): Promise<WorkspaceOption[]> {
  const current = ctx.workspace ?? { kind: 'network' as const };
  if (ctx.actor.role !== 'admin') {
    if (current.kind !== 'location') return [{ value: current.kind, workspace: current, kind: current.kind, name: null }];
    const [loc] = await getDb().select({ id: locations.id, name: locations.name, type: locations.type, cexKind: locations.cexKind }).from(locations)
      .where(eq(locations.id, current.locationId));
    return [{ value: current.locationId, workspace: current, kind: loc?.type ?? 'restaurant', name: loc?.name ?? null, cexKind: loc?.cexKind ?? null }];
  }
  const rows = await getDb().select({ id: locations.id, name: locations.name, type: locations.type, cexKind: locations.cexKind }).from(locations)
    .where(and(eq(locations.isActive, true), inArray(locations.type, [...PLACE_TYPES]))).orderBy(asc(locations.name));
  return [
    { value: WORKSPACE_NETWORK, workspace: { kind: 'network' }, kind: 'network', name: null },
    ...rows.map((l): WorkspaceOption => ({ value: l.id, workspace: { kind: 'location', locationId: l.id }, kind: l.type, name: l.name, cexKind: l.cexKind })),
    { value: WORKSPACE_PURCHASER, workspace: { kind: 'purchasing' }, kind: 'purchasing', name: null },
  ];
}
