// Область видимости тревоги по ролям (M.3.9): кому она приходит и кто её видит.
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alerts, users } from '@/db/schema';
import { accountantResolver, servedLocationIdsOf } from '@/domain/identity/actorScope';
import type { Tx } from '@/domain/platform';
import type { Actor, Id, Role } from '@/domain/platform/types';
import { alertPolicyOf } from './registry';
import { ALERT_TYPES, type AlertType } from './types';

type Where = { locationId: Id | null; legalEntityId: Id | null };
const POINT_ROLES: readonly Role[] = ['point_manager', 'cex_receiver', 'warehouse_receiver'];
const legalEntityOf = (data: unknown): Id | null => {
  const id = (data as { legalEntityId?: unknown } | null)?.legalEntityId;
  return typeof id === 'string' ? id : null;
};
export const alertWhere = (alert: { locationId: Id | null; data: unknown }): Where => ({ locationId: alert.locationId, legalEntityId: legalEntityOf(alert.data) });

/** Люди, которым приходит тревога: учредители, если `admin` в audience, и роли audience в своей области. */
export async function audienceUserIds(tx: Tx, audience: readonly Role[], where: Where): Promise<Id[]> {
  const ids = new Set<Id>();
  const byRole = async (roles: Role[]) => (roles.length === 0 ? [] : (await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, roles)))).map((r) => r.id));
  const wholeRoles = audience.filter((r) => r === 'admin' || r === 'chief_accountant' || r === 'purchaser');
  for (const id of await byRole(wholeRoles)) ids.add(id);
  if (where.locationId) {
    const pointRoles = audience.filter((r) => POINT_ROLES.includes(r));
    if (pointRoles.length > 0) {
      const rows = await tx.select({ id: users.id }).from(users)
        .where(and(eq(users.isActive, true), inArray(users.role, pointRoles), eq(users.locationId, where.locationId)));
      for (const r of rows) ids.add(r.id);
    }
    if (audience.includes('cash_manager')) {
      for (const id of await byRole(['cash_manager'])) {
        if ((await servedLocationIdsOf(tx, id)).includes(where.locationId)) ids.add(id);
      }
    }
  }
  if (audience.includes('ip_accountant') && where.legalEntityId) {
    const active = await byRole(['ip_accountant']);
    for (const id of await accountantResolver().accountantsOf(tx, where.legalEntityId)) if (active.includes(id)) ids.add(id);
  }
  return [...ids];
}

/** Видит ли человек тревогу: учредитель — любую; остальные — роль в audience и своя область (точка, обслуживаемые точки, ИП). */
export function canSeeAlert(actor: Actor, alert: { type: string; locationId: Id | null; data: unknown; responsibleUserId: Id | null }): boolean {
  if (actor.role === 'admin' || alert.responsibleUserId === actor.userId) return true;
  const policy = alertPolicyOf(alert.type);
  if (!policy.audience.includes(actor.role) || policy.onlyResponsible?.includes(actor.role)) return false;
  return inOwnArea(actor, alertWhere(alert));
}

function inOwnArea(actor: Actor, where: Where): boolean {
  if (POINT_ROLES.includes(actor.role)) return Boolean(where.locationId) && where.locationId === actor.locationId;
  if (actor.role === 'cash_manager') return Boolean(where.locationId) && (actor.servedLocationIds ?? []).includes(where.locationId as string);
  if (actor.role === 'ip_accountant') return Boolean(where.legalEntityId) && (actor.legalEntityIds ?? []).includes(where.legalEntityId as string);
  return true;
}

/** Решает ли человек эту тревогу кнопками: учредитель — всегда; остальные — роль в resolvers и своя область. */
export function canResolveAlert(actor: Actor, alert: { type: string; locationId: Id | null; data: unknown }): boolean {
  if (actor.role === 'admin') return true;
  return alertPolicyOf(alert.type).resolvers.includes(actor.role) && inOwnArea(actor, alertWhere(alert));
}

/** Условие списка: виды, где роль в audience, и её область (SQL, чтобы страницы шли по курсору). null — учредителю без условия. */
export function visibleAlertsCondition(actor: Actor): SQL | null | 'none' {
  if (actor.role === 'admin') return null;
  const types: AlertType[] = ALERT_TYPES.filter((t) => alertPolicyOf(t).audience.includes(actor.role) && !alertPolicyOf(t).onlyResponsible?.includes(actor.role));
  const own = sql`${alerts.responsibleUserId} = ${actor.userId}`;
  if (types.length === 0) return ALERT_TYPES.some((t) => alertPolicyOf(t).onlyResponsible?.includes(actor.role)) ? sql`${own}` : 'none';
  const typeIn = inArray(alerts.type, types);
  let area: SQL | undefined;
  if (POINT_ROLES.includes(actor.role)) area = actor.locationId ? eq(alerts.locationId, actor.locationId) : sql`false`;
  else if (actor.role === 'cash_manager') area = (actor.servedLocationIds ?? []).length ? inArray(alerts.locationId, [...(actor.servedLocationIds ?? [])]) : sql`false`;
  else if (actor.role === 'ip_accountant') area = (actor.legalEntityIds ?? []).length ? sql`${alerts.data}->>'legalEntityId' in (${sql.join((actor.legalEntityIds ?? []).map((id) => sql`${id}`), sql`, `)})` : sql`false`;
  return sql`(${own} or (${typeIn}${area ? sql` and ${area}` : sql``}))`;
}
