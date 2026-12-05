// Менеджер кассы и «Отключить и передать» (M-1, M-3).
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { locations, userLocations, users } from '@/db/schema';
import { recordChange, releaseLocationManager } from '@/domain/catalog/internal';
import { reassignOpenAlerts } from '@/domain/alerts/handover';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result, Role } from '@/domain/platform/types';
import { accountantResolver } from './actorScope';
import { can } from './permissions';
import { lockAdmins } from './guards';
import { revokeUserSessions } from './sessions';
import { CASH_LOCATION_TYPES } from './types';

const uuid = z.uuid('errors.field.invalid');
/** Роли, чьи ИП и точки переходят к другому человеку той же роли. */
const TRANSFERABLE: readonly Role[] = ['chief_accountant', 'ip_accountant', 'cash_manager'];
const ERR_ROLE = () => err('VALIDATION', 'errors.validation', { fields: { toUserId: 'sessions.handover.sameRole' } });

/** Точки менеджера кассы; пустой список = все точки. Правит только учредитель. */
export async function setServedLocations(ctx: Ctx, input: { userId: Id; locationIds: Id[] }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return err('FORBIDDEN');
  const parsed = z.object({ userId: uuid, locationIds: z.array(uuid).max(50) }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const locationIds = [...new Set(parsed.data.locationIds)];
  return withTx(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, parsed.data.userId));
    if (!user) return err('NOT_FOUND');
    if (user.role !== 'cash_manager') return err('VALIDATION', 'errors.validation', { fields: { userId: 'sessions.served.roleMismatch' } });
    if (locationIds.length > 0) {
      const found = await tx.select({ id: locations.id }).from(locations)
        .where(and(inArray(locations.id, locationIds), eq(locations.isActive, true), inArray(locations.type, [...CASH_LOCATION_TYPES])));
      if (found.length !== locationIds.length) return err('VALIDATION', 'errors.validation', { fields: { locationIds: 'sessions.served.locationType' } });
    }
    const before = await tx.select({ id: userLocations.locationId }).from(userLocations).where(eq(userLocations.userId, user.id));
    await tx.delete(userLocations).where(eq(userLocations.userId, user.id));
    if (locationIds.length > 0) await tx.insert(userLocations).values(locationIds.map((locationId) => ({ userId: user.id, locationId })));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: user.id, action: 'set_served_locations',
      before: { locationIds: before.map((r) => r.id) }, after: { locationIds } });
    return ok(undefined);
  });
}

/**
 * «Отключить и передать»: учётка неактивна, сессии отозваны; ИП (бухгалтер по ИП), точки (менеджер кассы) и открытые тревоги
 * уходят выбранному человеку той же роли. Действия прежнего остаются в журнале.
 */
export async function disableAndTransfer(ctx: Ctx, input: { fromUserId: Id; toUserId: Id }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return err('FORBIDDEN');
  const parsed = z.object({ fromUserId: uuid, toUserId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { fromUserId, toUserId } = parsed.data;
  if (fromUserId === toUserId) return ERR_ROLE();
  return withTx(async (tx) => {
    await lockAdmins(tx);
    const rows = await tx.select().from(users).where(inArray(users.id, [fromUserId, toUserId]));
    const from = rows.find((u) => u.id === fromUserId);
    const to = rows.find((u) => u.id === toUserId);
    if (!from || !to) return err('NOT_FOUND');
    if (!TRANSFERABLE.includes(from.role) || to.role !== from.role) return ERR_ROLE();
    if (!to.isActive) return err('VALIDATION', 'errors.validation', { fields: { toUserId: 'sessions.handover.inactive' } });
    if (from.role === 'cash_manager') await moveServedLocations(tx, fromUserId, toUserId);
    if (from.role === 'ip_accountant') await accountantResolver().reassign(tx, { fromUserId, toUserId });
    await reassignOpenAlerts(tx, { fromUserId, toUserId });
    await tx.update(users).set({ isActive: false }).where(eq(users.id, fromUserId));
    await releaseLocationManager(tx, { userId: fromUserId, now: ctx.now, actorUserId: ctx.actor.userId });
    await revokeUserSessions(tx, { userId: fromUserId, now: ctx.now });
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: fromUserId, action: 'disable_and_transfer',
      before: { isActive: from.isActive }, after: { isActive: false, transferredTo: toUserId } });
    return ok(undefined);
  });
}

/** Объединение точек; «все точки» (нет строк) у любого из двоих даёт «все». */
async function moveServedLocations(tx: Parameters<Parameters<typeof withTx>[0]>[0], fromUserId: Id, toUserId: Id): Promise<void> {
  const fromRows = await tx.select({ id: userLocations.locationId }).from(userLocations).where(eq(userLocations.userId, fromUserId));
  const toRows = await tx.select({ id: userLocations.locationId }).from(userLocations).where(eq(userLocations.userId, toUserId));
  await tx.delete(userLocations).where(eq(userLocations.userId, fromUserId));
  if (fromRows.length === 0) {
    await tx.delete(userLocations).where(eq(userLocations.userId, toUserId));
    return;
  }
  if (toRows.length === 0) return;
  const known = new Set(toRows.map((r) => r.id));
  const extra = fromRows.filter((r) => !known.has(r.id));
  if (extra.length > 0) await tx.insert(userLocations).values(extra.map((r) => ({ userId: toUserId, locationId: r.id })));
}
