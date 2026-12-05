import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { sessions, users } from '@/db/schema';
import { clock, type Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { loadActorScope } from './actorScope';
import type { DeviceInfo, SessionInfo } from './types';

// Сессия (§5): токен 32 байта в cookie, в базе только SHA-256; 30 дней от последней активности.
const TOKEN_BYTES = 32;
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
const TOUCH_EVERY_MS = 10 * 60_000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(tx: Tx, args: { userId: Id; device: DeviceInfo; now: Date }): Promise<string> {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  await tx.insert(sessions).values({
    tokenHash: hashToken(token), userId: args.userId, deviceId: args.device.deviceId, userAgent: args.device.userAgent,
    ip: args.device.ip, createdAt: args.now, lastSeenAt: args.now, expiresAt: new Date(args.now.getTime() + SESSION_TTL_MS),
  });
  return token;
}

/** Завершает все сессии человека (отключение, смена роли или точки, сброс пароля); except — текущая остаётся. */
export async function revokeUserSessions(tx: Tx, args: { userId: Id; now: Date; exceptSessionId?: Id }): Promise<void> {
  const conditions = [eq(sessions.userId, args.userId), isNull(sessions.revokedAt)];
  if (args.exceptSessionId) conditions.push(ne(sessions.id, args.exceptSessionId));
  await tx.update(sessions).set({ revokedAt: args.now }).where(and(...conditions));
}

export async function getSession(sessionToken: string, now: Date): Promise<SessionInfo | null> {
  if (!sessionToken) return null;
  const db = getDb();
  const [row] = await db.select({ session: sessions, user: users }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(sessionToken)), isNull(sessions.revokedAt)));
  if (!row || row.session.expiresAt <= now || !row.user.isActive) return null;
  if (now.getTime() - row.session.lastSeenAt.getTime() >= TOUCH_EVERY_MS) {
    await db.update(sessions).set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) })
      .where(eq(sessions.id, row.session.id));
  }
  const { user, session } = row;
  const areas = await loadActorScope(db, user);
  return {
    actor: { userId: user.id, fullName: user.fullName, role: user.role, locationId: user.locationId, locale: user.locale, sessionId: session.id, deviceId: session.deviceId, ...areas },
    mustChangePassword: user.mustChangePassword,
  };
}

export async function resolveSession(sessionToken: string, now: Date) {
  return (await getSession(sessionToken, now))?.actor ?? null;
}

export async function logout(sessionToken: string): Promise<void> {
  if (!sessionToken) return;
  await getDb().update(sessions).set({ revokedAt: clock.now() })
    .where(and(eq(sessions.tokenHash, hashToken(sessionToken)), isNull(sessions.revokedAt)));
}
