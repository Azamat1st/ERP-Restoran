// «Входы и устройства» (M-4): свои сессии и «Выйти со всех устройств»; учредитель — то же для любой учётки.
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { sessions } from '@/db/schema';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { can } from './permissions';
import { revokeUserSessions } from './sessions';
import type { SessionRow } from './types';

const uuid = z.uuid('errors.field.invalid');

/** Чьи сессии можно трогать: свои — всегда, чужие — только с `users.manage` (учредитель). */
function targetUserId(ctx: Ctx, userId: Id | undefined): Id | null {
  const target = userId ?? ctx.actor.userId;
  return target === ctx.actor.userId || can(ctx.actor, 'users.manage') ? target : null;
}

/** Активные сессии: устройство, адрес и время; текущая помечена. */
export async function listMySessions(ctx: Ctx, input: { userId?: Id } = {}): Promise<Result<SessionRow[]>> {
  const parsed = z.object({ userId: uuid.optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const target = targetUserId(ctx, parsed.data.userId);
  if (!target) return err('FORBIDDEN');
  const rows = await getDb().select().from(sessions)
    .where(and(eq(sessions.userId, target), isNull(sessions.revokedAt), gt(sessions.expiresAt, ctx.now)))
    .orderBy(desc(sessions.lastSeenAt));
  return ok(rows.map((s) => ({ id: s.id, deviceId: s.deviceId, userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(), isCurrent: s.id === ctx.actor.sessionId })));
}

/** «Выйти со всех устройств»: отзывает все сессии, кроме текущей (у чужой учётки — все); возвращает число отозванных. */
export async function revokeAllSessions(ctx: Ctx, input: { userId?: Id } = {}): Promise<Result<{ revoked: number }>> {
  const parsed = z.object({ userId: uuid.optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const target = targetUserId(ctx, parsed.data.userId);
  if (!target) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const before = await tx.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.userId, target), isNull(sessions.revokedAt)));
    const own = target === ctx.actor.userId;
    await revokeUserSessions(tx, { userId: target, now: ctx.now, exceptSessionId: own ? ctx.actor.sessionId : undefined });
    return ok({ revoked: before.filter((s) => !own || s.id !== ctx.actor.sessionId).length });
  });
}
