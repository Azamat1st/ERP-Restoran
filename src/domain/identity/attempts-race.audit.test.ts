// АУДИТ B4 (boundary): лимит попыток входа (§5: 5 неудач по логину, 30 с адреса за 15 минут → блокировка) держится и под
// пачкой одновременных запросов: проверка лимита и запись попытки неразрывны. Утверждения не зависят от порядка, в котором сервер разберёт пачку.
import { and, eq, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { authAttempts } from '@/db/schema';
import { makeWorld, resetDb, WORLD_PASSWORD, type World } from '@/testkit';
import { LOGIN_FAILS_PER_IP, LOGIN_FAILS_PER_LOGIN } from './attempts';
import { login } from './index';

let w: World;
const NOW = new Date('2026-12-05T08:00:00Z');
const device = { deviceId: 'dev-audit', userAgent: 'vitest', ip: '10.0.0.7' };
const codeOf = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : (r.error?.code ?? '?'));
const countOf = (codes: string[], code: string) => codes.filter((c) => c === code).length;
/** Сколько неудач записано в журнал попыток. */
const failuresRecorded = async (where: SQL) => (await getDb().select({ id: authAttempts.id }).from(authAttempts).where(and(where, eq(authAttempts.success, false)))).length;
const loginFailures = () => failuresRecorded(and(eq(authAttempts.kind, 'login'), eq(authAttempts.subject, 'admin')) as SQL);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
});

describe('АУДИТ boundary: лимит попыток держится и под одновременными запросами', () => {
  it('BOUNDARY-4: 200 одновременных неверных паролей к одному логину — проверено и записано ровно 5, остальные RATE_LIMITED', async () => {
    const BURST = 200;
    const codes = (await Promise.all(Array.from({ length: BURST }, (_, i) => login({ login: 'admin', password: `wrong-password-${i}`, device, now: NOW })))).map(codeOf);
    // Каждая «UNAUTHENTICATED» — проверенный сервером вариант пароля: их и записанных неудач не больше предела, сколько бы запросов ни пришло разом.
    expect({ evaluated: countOf(codes, 'UNAUTHENTICATED'), rateLimited: countOf(codes, 'RATE_LIMITED'), recorded: await loginFailures() })
      .toEqual({ evaluated: LOGIN_FAILS_PER_LOGIN, rateLimited: BURST - LOGIN_FAILS_PER_LOGIN, recorded: LOGIN_FAILS_PER_LOGIN });
  });

  it('BOUNDARY-4: верный пароль в пачке с 20 неверными — неудач проверено и записано ровно 5, после пачки логин заблокирован', async () => {
    const guesses = [...Array.from({ length: 20 }, (_, i) => `wrong-password-${i}`), WORLD_PASSWORD];
    const codes = (await Promise.all(guesses.map((password) => login({ login: 'admin', password, device, now: NOW })))).map(codeOf);
    // Верный пароль законно входит, если сервер разобрал его раньше пятой неудачи, иначе упирается в блокировку — но неудач всё равно ровно предел.
    expect(['OK', 'RATE_LIMITED']).toContain(codes.at(-1));
    expect({ evaluated: countOf(codes.slice(0, -1), 'UNAUTHENTICATED'), recorded: await loginFailures() }).toEqual({ evaluated: LOGIN_FAILS_PER_LOGIN, recorded: LOGIN_FAILS_PER_LOGIN });
    expect(codeOf(await login({ login: 'admin', password: WORLD_PASSWORD, device, now: NOW }))).toBe('RATE_LIMITED');
  });

  it('BOUNDARY-4: 60 одновременных неверных входов с одного адреса по разным логинам — проверено и записано ровно 30 (предел по адресу)', async () => {
    const BURST = 2 * LOGIN_FAILS_PER_IP;
    const codes = (await Promise.all(Array.from({ length: BURST }, (_, i) => login({ login: `ghost-${i}`, password: 'wrong-password', device, now: NOW })))).map(codeOf);
    const recorded = await failuresRecorded(and(eq(authAttempts.kind, 'login'), eq(authAttempts.ip, device.ip)) as SQL);
    expect({ evaluated: countOf(codes, 'UNAUTHENTICATED'), rateLimited: countOf(codes, 'RATE_LIMITED'), recorded })
      .toEqual({ evaluated: LOGIN_FAILS_PER_IP, rateLimited: BURST - LOGIN_FAILS_PER_IP, recorded: LOGIN_FAILS_PER_IP });
  });
});
