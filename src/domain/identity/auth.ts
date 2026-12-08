import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import { recordChange } from '@/domain/catalog/internal';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Locale, Result, Role } from '@/domain/platform/types';
import { lockAttempts, loginLockedUntil, recordAttempt } from './attempts';
import { localeSchema, passwordEqualsLogin, passwordSchema } from './rules';
import { hashSecret, verifySecret } from './secrets';
import { createSession, revokeUserSessions } from './sessions';
import type { DeviceInfo } from './types';

const INVALID_CREDENTIALS = 'identity.login.invalid';
const LOGIN_INPUT_MAX = 200;
const rateLimited = (retryAt: Date) => err('RATE_LIMITED', 'identity.login.rateLimited', { meta: { retryAt: retryAt.toISOString() } });

/** Вход (§5): ошибка всегда «Неверный логин или пароль»; 5 неудач по логину или 30 с IP за 15 минут — RATE_LIMITED. */
export async function login(input: { login: string; password: string; device: DeviceInfo; now: Date }):
  Promise<Result<{ sessionToken: string; mustChangePassword: boolean; locale: Locale; role: Role }>> {
  const loginName = String(input.login ?? '').trim().toLowerCase().slice(0, LOGIN_INPUT_MAX);
  const password = String(input.password ?? '').slice(0, LOGIN_INPUT_MAX);
  const { device, now } = input;

  const retryAt = await loginLockedUntil(getDb(), { login: loginName, ip: device.ip, now });
  if (retryAt) return rateLimited(retryAt);

  const [user] = loginName ? await getDb().select().from(users).where(eq(users.login, loginName)) : [];
  const valid = await verifySecret(user?.passwordHash ?? null, password);

  return withTx(async (tx) => {
    // Лимит проверяется ещё раз под блокировкой логина и адреса, в одной транзакции с записью попытки: пачка одновременных запросов
    // проходит проверку выше раньше первой записанной неудачи. Отказ возвращается, а не бросается.
    await lockAttempts(tx, [`login:${loginName}`, ...(device.ip ? [`ip:${device.ip}`] : [])]);
    const lockedAt = await loginLockedUntil(tx, { login: loginName, ip: device.ip, now });
    if (lockedAt) return rateLimited(lockedAt);
    const success = Boolean(user && user.isActive && valid);
    await recordAttempt(tx, { kind: 'login', subject: loginName, ip: device.ip, actorUserId: null, deviceId: device.deviceId, success, at: now });
    if (!user || !success) return err('UNAUTHENTICATED', INVALID_CREDENTIALS);
    const sessionToken = await createSession(tx, { userId: user.id, device, now });
    return ok({ sessionToken, mustChangePassword: user.mustChangePassword, locale: user.locale, role: user.role });
  });
}

const changePasswordSchema = z.object({ currentPassword: z.string().max(LOGIN_INPUT_MAX), newPassword: passwordSchema });

/** Смена своего пароля: те же правила; снимает «временный»; другие сессии человека завершаются. */
export async function changeOwnPassword(ctx: Ctx, input: { currentPassword: string; newPassword: string }): Promise<Result<void>> {
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const [user] = await getDb().select().from(users).where(and(eq(users.id, ctx.actor.userId), eq(users.isActive, true)));
  if (!user) return err('UNAUTHENTICATED');
  if (passwordEqualsLogin(parsed.data.newPassword, user.login)) {
    return err('VALIDATION', 'errors.validation', { fields: { newPassword: 'identity.password.equalsLogin' } });
  }
  if (!(await verifySecret(user.passwordHash, parsed.data.currentPassword))) {
    return err('VALIDATION', 'errors.validation', { fields: { currentPassword: 'identity.password.currentWrong' } });
  }
  const passwordHash = await hashSecret(parsed.data.newPassword);
  return withTx(async (tx) => {
    await tx.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, user.id));
    await revokeUserSessions(tx, { userId: user.id, now: ctx.now, exceptSessionId: ctx.actor.sessionId });
    await recordChange(tx, { at: ctx.now, actorUserId: user.id, entity: 'user', entityId: user.id, action: 'change_password',
      before: { mustChangePassword: user.mustChangePassword }, after: { mustChangePassword: false } });
    return ok(undefined);
  });
}

/** Язык в профиле (история 96). */
export async function setOwnLocale(ctx: Ctx, input: { locale: Locale }): Promise<Result<void>> {
  const parsed = localeSchema.safeParse(input?.locale);
  if (!parsed.success) return err('VALIDATION', 'errors.validation', { fields: { locale: 'errors.field.invalid' } });
  return withTx(async (tx) => {
    const [before] = await tx.select({ locale: users.locale }).from(users).where(eq(users.id, ctx.actor.userId));
    if (!before) return err('UNAUTHENTICATED');
    await tx.update(users).set({ locale: parsed.data }).where(eq(users.id, ctx.actor.userId));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'user', entityId: ctx.actor.userId, action: 'update',
      before: { locale: before.locale }, after: { locale: parsed.data } });
    return ok(undefined);
  });
}
