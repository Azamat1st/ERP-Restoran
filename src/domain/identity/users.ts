import { and, asc, eq, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { userLocations, users } from '@/db/schema';
import { recordChange, releaseLocationManager } from '@/domain/catalog/internal';
import { err, ok, validationError, withTx } from '@/domain/platform';
import { ROLES, type Ctx, type Id, type Locale, type Result, type Role } from '@/domain/platform/types';
import { activeAdminCount, checkRoleLocation, lockAdmins } from './guards';
import { idempotentId, uniqueViolation } from './idempotency';
import { accountantResolver } from './actorScope';
import { can } from './permissions';
import { fullNameSchema, localeSchema, loginSchema, passwordEqualsLogin, passwordSchema } from './rules';
import { hashSecret } from './secrets';
import { revokeUserSessions } from './sessions';
import { MAX_ACTIVE_ADMINS, ROLE_LOCATION_TYPES, type UserRow } from './types';

const forbidden = () => err('FORBIDDEN');
const adminLimit = () => err('CONFLICT', 'identity.users.adminLimit');
const lastAdmin = () => err('CONFLICT', 'identity.users.lastAdmin');
const loginTaken = () => err('VALIDATION', 'errors.validation', { fields: { login: 'identity.login.taken' } });
const equalsLogin = (field: string) => err('VALIDATION', 'errors.validation', { fields: { [field]: 'identity.password.equalsLogin' } });

const uuid = z.uuid('errors.field.invalid');
const createSchema = z.object({
  idempotencyKey: z.string().min(1).max(100), fullName: fullNameSchema, login: loginSchema, role: z.enum(ROLES),
  locationId: uuid.nullable(), locale: localeSchema, tempPassword: passwordSchema,
});
const updateSchema = z.object({
  userId: uuid, fullName: fullNameSchema.optional(), role: z.enum(ROLES).optional(), locationId: uuid.nullable().optional(), locale: localeSchema.optional(),
});

const toRow = (u: typeof users.$inferSelect): UserRow => ({
  id: u.id, fullName: u.fullName, login: u.login, role: u.role, locationId: u.locationId, locale: u.locale,
  isActive: u.isActive, mustChangePassword: u.mustChangePassword, createdAt: u.createdAt.toISOString(),
});

export async function createUser(ctx: Ctx, input: { idempotencyKey: string; fullName: string; login: string; role: Role;
  locationId: Id | null; locale: Locale; tempPassword: string }): Promise<Result<{ userId: Id }>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  if (passwordEqualsLogin(data.tempPassword, data.login)) return equalsLogin('tempPassword');
  const id = idempotentId('user', ctx.actor.userId, data.idempotencyKey);
  const replay = { ok: true as const, data: { userId: id }, replayed: true };
  const passwordHash = await hashSecret(data.tempPassword);

  try {
    return await withTx(async (tx) => {
      await lockAdmins(tx);
      if ((await tx.select({ id: users.id }).from(users).where(eq(users.id, id))).length > 0) return replay;
      if ((await tx.select({ id: users.id }).from(users).where(eq(users.login, data.login))).length > 0) return loginTaken();
      const locationError = await checkRoleLocation(tx, data.role, data.locationId);
      if (locationError) return locationError;
      if (data.role === 'admin' && (await activeAdminCount(tx)) >= MAX_ACTIVE_ADMINS) return adminLimit();
      await tx.insert(users).values({
        id, fullName: data.fullName, login: data.login, passwordHash, mustChangePassword: true, role: data.role,
        locationId: data.locationId, locale: data.locale, createdAt: ctx.now, createdBy: ctx.actor.userId,
      });
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: id, action: 'create', before: null,
        after: { fullName: data.fullName, login: data.login, role: data.role, locationId: data.locationId, locale: data.locale } });
      return ok({ userId: id });
    });
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique?.constraint === 'users_pkey') return replay;
    if (unique) return loginTaken();
    throw error;
  }
}

export async function updateUser(ctx: Ctx, input: { userId: Id; fullName?: string; role?: Role; locationId?: Id | null; locale?: Locale }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  return withTx(async (tx) => {
    await lockAdmins(tx);
    const [user] = await tx.select().from(users).where(eq(users.id, data.userId));
    if (!user) return err('NOT_FOUND');
    const role = data.role ?? user.role;
    const roleChanged = role !== user.role;
    // Роль без точки сама снимает привязку, если точку явно не передали.
    const keepLocation = ROLE_LOCATION_TYPES[role] === null ? null : user.locationId;
    const nextLocation = data.locationId !== undefined ? data.locationId : roleChanged ? keepLocation : user.locationId;
    const locationChanged = nextLocation !== user.locationId;
    if (roleChanged || locationChanged) {
      const locationError = await checkRoleLocation(tx, role, nextLocation);
      if (locationError) return locationError;
    }
    if (user.isActive && roleChanged) {
      const admins = await activeAdminCount(tx);
      if (user.role === 'admin' && admins <= 1) return lastAdmin();
      if (role === 'admin' && admins >= MAX_ACTIVE_ADMINS) return adminLimit();
    }
    const after = { fullName: data.fullName ?? user.fullName, role, locationId: nextLocation, locale: data.locale ?? user.locale };
    await tx.update(users).set(after).where(eq(users.id, user.id));
    if (roleChanged && user.role === 'cash_manager') await tx.delete(userLocations).where(eq(userLocations.userId, user.id));
    if (user.role === 'point_manager' && (roleChanged || locationChanged)) await releaseLocationManager(tx, { userId: user.id, now: ctx.now, actorUserId: ctx.actor.userId });
    if (roleChanged && user.role === 'ip_accountant') await accountantResolver().release?.(tx, { userId: user.id });
    if (roleChanged || locationChanged) await revokeUserSessions(tx, { userId: user.id, now: ctx.now });
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: user.id, action: 'update',
      before: { fullName: user.fullName, role: user.role, locationId: user.locationId, locale: user.locale }, after });
    return ok(undefined);
  });
}

/** Сброс пароля админом: временный пароль, все сессии завершены, при входе — снова смена. */
export async function resetUserPassword(ctx: Ctx, input: { userId: Id; tempPassword: string }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ userId: uuid, tempPassword: passwordSchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const [user] = await getDb().select().from(users).where(eq(users.id, parsed.data.userId));
  if (!user) return err('NOT_FOUND');
  if (passwordEqualsLogin(parsed.data.tempPassword, user.login)) return equalsLogin('tempPassword');
  const passwordHash = await hashSecret(parsed.data.tempPassword);
  return withTx(async (tx) => {
    await tx.update(users).set({ passwordHash, mustChangePassword: true }).where(eq(users.id, user.id));
    await revokeUserSessions(tx, { userId: user.id, now: ctx.now });
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: user.id, action: 'reset_password',
      before: { mustChangePassword: user.mustChangePassword }, after: { mustChangePassword: true } });
    return ok(undefined);
  });
}

export async function setUserActive(ctx: Ctx, input: { userId: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ userId: uuid, active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { userId, active } = parsed.data;
  return withTx(async (tx) => {
    await lockAdmins(tx);
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) return err('NOT_FOUND');
    if (user.isActive === active) return ok(undefined);
    if (user.role === 'admin') {
      const admins = await activeAdminCount(tx);
      if (!active && admins <= 1) return lastAdmin();
      if (active && admins >= MAX_ACTIVE_ADMINS) return adminLimit();
    }
    await tx.update(users).set({ isActive: active }).where(eq(users.id, userId));
    if (!active) {
      await revokeUserSessions(tx, { userId, now: ctx.now });
      await releaseLocationManager(tx, { userId, now: ctx.now, actorUserId: ctx.actor.userId });
    }
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: userId,
      action: active ? 'activate' : 'deactivate', before: { isActive: user.isActive }, after: { isActive: active } });
    return ok(undefined);
  });
}

/** Внутренняя: активные учётки роли — `{ userId, name }` по имени (без прав; список назначаемых зовёт владелец экрана). */
export async function activeUsersOfRole(role: Role): Promise<{ userId: Id; name: string }[]> {
  return getDb().select({ userId: users.id, name: users.fullName }).from(users)
    .where(and(eq(users.role, role), eq(users.isActive, true))).orderBy(asc(users.fullName), asc(users.id));
}

export async function listUsers(ctx: Ctx, input: { role?: Role; locationId?: Id; active?: boolean }): Promise<Result<UserRow[]>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ role: z.enum(ROLES).optional(), locationId: uuid.optional(), active: z.boolean().optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const where: SQL[] = [];
  if (parsed.data.role) where.push(eq(users.role, parsed.data.role));
  if (parsed.data.locationId) where.push(eq(users.locationId, parsed.data.locationId));
  if (parsed.data.active !== undefined) where.push(eq(users.isActive, parsed.data.active));
  const rows = await getDb().select().from(users).where(and(...where)).orderBy(asc(users.fullName));
  return ok(rows.map(toRow));
}
