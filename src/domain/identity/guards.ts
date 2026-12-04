import { and, count, eq, sql } from 'drizzle-orm';
import { locations, users } from '@/db/schema';
import { err, type Tx } from '@/domain/platform';
import type { Id, LocationType, Result, Role } from '@/domain/platform/types';
import { ROLE_LOCATION_TYPES } from './types';

const ADMIN_LOCK_KEY = 2026120403;

/** Изменения, от которых зависит число активных админов, идут по одному. */
export async function lockAdmins(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_LOCK_KEY})`);
}

export async function activeAdminCount(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true)));
  return row.n;
}

const locationError = (messageKey: string): Result<never> => err('VALIDATION', 'errors.validation', { fields: { locationId: messageKey } });

/** Точка подходит: существует, активна и нужного типа. */
export async function checkLocationType(tx: Tx, locationId: Id, types: readonly LocationType[], messageKey: string): Promise<Result<never> | null> {
  const [loc] = await tx.select({ type: locations.type, isActive: locations.isActive }).from(locations).where(eq(locations.id, locationId));
  if (!loc || !loc.isActive || !types.includes(loc.type)) return locationError(messageKey);
  return null;
}

/** Роль ↔ точка по §4: менеджер — ресторан или Маркет, приёмщики — свой тип, админ и закупщик — без точки. */
export async function checkRoleLocation(tx: Tx, role: Role, locationId: Id | null): Promise<Result<never> | null> {
  const types = ROLE_LOCATION_TYPES[role];
  if (!types) return locationId ? locationError('identity.users.noLocationForRole') : null;
  if (!locationId) return locationError('identity.users.locationRequired');
  return checkLocationType(tx, locationId, types, 'identity.users.locationTypeMismatch');
}
