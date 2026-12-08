import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { authAttempts } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { getDb } from '@/db/client';
import type { Id } from '@/domain/platform/types';

// Ограничение попыток (§5): таблица в базе, переживает перезапуск.
export const ATTEMPT_WINDOW_MS = 15 * 60_000;
export const LOGIN_FAILS_PER_LOGIN = 5;
export const LOGIN_FAILS_PER_IP = 30;
export const PIN_FAILS = 5;

/** Пространство advisory-блокировок попыток входа и PIN (7001–7007 заняты остатком, деньгами, утверждениями, банком). */
const ATTEMPT_LOCK_NAMESPACE = 7008;

/**
 * Делает проверку лимита и запись попытки неразрывными для ключей (`login:<логин>`, `ip:<адрес>`, `pin:<сотрудник>`): без неё пачка
 * одновременных запросов проходит проверку раньше, чем записана первая неудача. Блокировки берутся одним запросом по возрастанию ключа
 * и держатся до конца транзакции — вызывающий проверяет лимит и пишет попытку в ней же.
 */
export async function lockAttempts(tx: Tx, keys: readonly string[]): Promise<void> {
  const list = sql.join(keys.map((key) => sql`${key}`), sql`, `);
  await tx.execute(sql`select pg_advisory_xact_lock(${ATTEMPT_LOCK_NAMESPACE}, s.k)
    from (select distinct hashtext(v) as k from unnest(array[${list}]::text[]) as v order by k) s`);
}

type Where = ReturnType<typeof eq>;

/** Время, когда закончится блокировка, или null — если неудач в окне меньше limit. */
async function lockedUntil(tx: Tx | ReturnType<typeof getDb>, where: Where, limit: number, now: Date): Promise<Date | null> {
  const windowStart = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
  const rows = await tx.select({ at: authAttempts.at }).from(authAttempts)
    .where(and(where, eq(authAttempts.success, false), gt(authAttempts.at, windowStart)))
    .orderBy(desc(authAttempts.at)).limit(limit);
  if (rows.length < limit) return null;
  return new Date(rows[limit - 1].at.getTime() + ATTEMPT_WINDOW_MS);
}

export async function loginLockedUntil(tx: Tx | ReturnType<typeof getDb>, args: { login: string; ip: string | null; now: Date }): Promise<Date | null> {
  const byLogin = await lockedUntil(tx, and(eq(authAttempts.kind, 'login'), eq(authAttempts.subject, args.login)) as Where, LOGIN_FAILS_PER_LOGIN, args.now);
  if (byLogin) return byLogin;
  if (!args.ip) return null;
  return lockedUntil(tx, and(eq(authAttempts.kind, 'login'), eq(authAttempts.ip, args.ip)) as Where, LOGIN_FAILS_PER_IP, args.now);
}

/** Блокировки PIN сразу для списка работников — один сгруппированный запрос: id → конец блокировки (или нет в карте). */
export async function pinLocks(tx: Tx | ReturnType<typeof getDb>, args: { workerIds: Id[]; now: Date }): Promise<Map<Id, Date>> {
  if (args.workerIds.length === 0) return new Map();
  const windowStart = new Date(args.now.getTime() - ATTEMPT_WINDOW_MS);
  const rows = await tx.select({
    subject: authAttempts.subject,
    failures: sql<number>`count(*)::int`,
    nth: sql<Date | null>`(array_agg(${authAttempts.at} order by ${authAttempts.at} desc))[${sql.raw(String(PIN_FAILS))}]`,
  }).from(authAttempts)
    .where(and(eq(authAttempts.kind, 'pin'), eq(authAttempts.success, false), gt(authAttempts.at, windowStart), inArray(authAttempts.subject, args.workerIds)))
    .groupBy(authAttempts.subject);
  return new Map(rows.filter((r) => r.failures >= PIN_FAILS && r.nth)
    .map((r) => [r.subject, new Date(new Date(r.nth as Date).getTime() + ATTEMPT_WINDOW_MS)]));
}

/** Неудачи PIN работника в окне и время конца блокировки (5 за 15 минут → закрыт на 15 минут). */
export async function pinFailures(tx: Tx | ReturnType<typeof getDb>, args: { workerId: Id; now: Date }): Promise<{ failures: number; lockedUntil: Date | null }> {
  const windowStart = new Date(args.now.getTime() - ATTEMPT_WINDOW_MS);
  const rows = await tx.select({ at: authAttempts.at }).from(authAttempts)
    .where(and(eq(authAttempts.kind, 'pin'), eq(authAttempts.subject, args.workerId), eq(authAttempts.success, false), gt(authAttempts.at, windowStart)))
    .orderBy(desc(authAttempts.at)).limit(PIN_FAILS);
  const lockedUntil = rows.length >= PIN_FAILS ? new Date(rows[PIN_FAILS - 1].at.getTime() + ATTEMPT_WINDOW_MS) : null;
  return { failures: rows.length, lockedUntil };
}

export async function recordAttempt(tx: Tx, row: {
  kind: 'login' | 'pin'; subject: string; ip: string | null; actorUserId: Id | null; deviceId: string | null; success: boolean; at: Date;
}): Promise<void> {
  await tx.insert(authAttempts).values(row);
}
