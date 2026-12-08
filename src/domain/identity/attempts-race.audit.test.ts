// АУДИТ B4, B5 (boundary): лимит попыток входа и PIN (§5: 5 неудач по логину, 30 с адреса, 5 по PIN за 15 минут → блокировка) держится и под
// пачкой одновременных запросов: проверка лимита и запись попытки неразрывны. Утверждения не зависят от порядка, в котором сервер разберёт пачку.
import { randomUUID } from 'node:crypto';
import { and, eq, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { authAttempts } from '@/db/schema';
import { createDocument, postMovements } from '@/domain/ledger';
import { issueToWorker } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import { makeWorld, resetDb, WORLD_PASSWORD, type World } from '@/testkit';
import { LOGIN_FAILS_PER_IP, LOGIN_FAILS_PER_LOGIN, PIN_FAILS } from './attempts';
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

  it('BOUNDARY-5: 9 одновременных неверных PIN сотрудника (выдача) — неудач записано ровно PIN_FAILS, после пачки и верный PIN заблокирован', async () => {
    await withTx(async (tx) => {
      const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: w.loc.warehouse }, { type: 'output', kind: null, status: 'posted',
        locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: 100 }], idempotencyKey: randomUUID() });
      await postMovements(tx, { documentId: doc.id });
    });
    const issue = (pin: string) => issueToWorker(w.ctx.warehouse, { idempotencyKey: randomUUID(), workerId: w.workers.loader.id, pin,
      lines: [{ productId: w.products.rice, qty: 1 }], overdraftConfirmed: false, clientCreatedAt: NOW.toISOString() });
    const wrongPins = Array.from({ length: 10 }, (_, i) => String(1000 + i)).filter((p) => p !== w.workers.loader.pin).slice(0, 9);
    const codes = (await Promise.all(wrongPins.map(issue))).map(codeOf);
    const recorded = await failuresRecorded(and(eq(authAttempts.kind, 'pin'), eq(authAttempts.subject, w.workers.loader.id)) as SQL);
    // Ответ «PIN неверен» — проверенный вариант: их не больше предела; неудач записано ровно предел, остальные запросы упёрлись в блокировку.
    expect(countOf(codes, 'PIN_INVALID')).toBeLessThanOrEqual(PIN_FAILS);
    expect({ recorded, answers: countOf(codes, 'PIN_INVALID') + countOf(codes, 'RATE_LIMITED') }).toEqual({ recorded: PIN_FAILS, answers: wrongPins.length });
    expect(codeOf(await issue(w.workers.loader.pin))).toBe('RATE_LIMITED');
  });
});
