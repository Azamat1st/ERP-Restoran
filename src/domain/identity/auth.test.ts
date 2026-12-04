import { createHash } from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { locations, products, sessions, settings, users } from '@/db/schema';
import { clock } from '@/domain/platform/clock';
import { makeWorld, resetDb, WORLD_PASSWORD } from '@/testkit';
import { changeOwnPassword, getSession, isSetupDone, login, logout, resolveSession, setupFirstRun } from './index';

const device = { deviceId: 'dev-1', userAgent: 'vitest', ip: '10.0.0.1' };
const START = new Date('2026-12-04T08:00:00Z');
const minutes = (n: number) => new Date(START.getTime() + n * 60_000);
const NINE = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ name: `Ресторан ${n}`, type: 'restaurant' as const, isPlaceholderName: true })),
  { name: 'Маркет', type: 'market' as const, isPlaceholderName: true },
  { name: 'Основной склад', type: 'warehouse' as const, isPlaceholderName: true },
  { name: 'Мясной цех', type: 'cex' as const, isPlaceholderName: true },
];
const setupInput = (loginName = 'boss') => ({
  admin: { fullName: 'Первый Админ', login: loginName, password: 'secret-pass-1', locale: 'ru' as const },
  timezone: 'Asia/Tashkent', currency: 'RUB', locations: NINE, device,
});

beforeEach(async () => {
  await resetDb();
  clock.set(START);
});

describe('первый запуск (§5)', () => {
  it('пустая база → настройка не выполнена; настройка создаёт админа, 9 точек-заготовок, настройки и сразу входит', async () => {
    expect(await isSetupDone()).toBe(false);
    const result = await setupFirstRun(setupInput());
    expect(result.ok).toBe(true);
    expect(await isSetupDone()).toBe(true);
    const actor = await resolveSession(result.ok ? result.data.sessionToken : '', clock.now());
    expect(actor).toMatchObject({ role: 'admin', fullName: 'Первый Админ', locationId: null, locale: 'ru' });
    const locs = await getDb().select().from(locations);
    expect(locs.map((l) => l.name).sort()).toEqual(NINE.map((l) => l.name).sort());
    expect(locs.every((l) => l.isPlaceholderName && l.isActive)).toBe(true);
    const [row] = await getDb().select().from(settings);
    expect(row).toMatchObject({ timezone: 'Asia/Tashkent', currencyCode: 'RUB', currencySymbol: '₽' });
    expect((await getDb().select({ n: count() }).from(products))[0].n).toBe(0);
  });

  it('две одновременные отправки — один админ, вторая получает SETUP_DONE', async () => {
    const [a, b] = await Promise.all([setupFirstRun(setupInput('boss')), setupFirstRun(setupInput('boss2'))]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    const loser = a.ok ? b : a;
    expect(loser.ok ? null : loser.error.code).toBe('SETUP_DONE');
    expect((await getDb().select({ n: count() }).from(users))[0].n).toBe(1);
    expect((await getDb().select({ n: count() }).from(locations))[0].n).toBe(9);
  });

  it('пароль, равный логину, и неверный логин — VALIDATION, ничего не создано', async () => {
    const bad = setupInput();
    const r1 = await setupFirstRun({ ...bad, admin: { ...bad.admin, password: 'bossbossboss', login: 'bossbossboss' } });
    expect(r1.ok ? null : r1.error.code).toBe('VALIDATION');
    const r2 = await setupFirstRun({ ...bad, admin: { ...bad.admin, login: 'Бо сс' } });
    expect(r2.ok ? null : r2.error.fields).toHaveProperty(['admin.login']);
    expect(await isSetupDone()).toBe(false);
  });
});

describe('вход и сессии (§5)', () => {
  it('логин без учёта регистра; хэш argon2id; в базе только SHA-256 токена', async () => {
    await makeWorld();
    const r = await login({ login: 'Rest1', password: WORLD_PASSWORD, device, now: clock.now() });
    expect(r.ok && r.data).toMatchObject({ mustChangePassword: false, role: 'point_manager', locale: 'ru' });
    const token = r.ok ? r.data.sessionToken : '';
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const rows = await getDb().select().from(sessions).where(eq(sessions.tokenHash, createHash('sha256').update(token).digest('hex')));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deviceId: 'dev-1', userAgent: 'vitest', ip: '10.0.0.1' });
  });

  it('неверный пароль и неизвестный логин — одно и то же «Неверный логин или пароль»', async () => {
    await makeWorld();
    const wrong = await login({ login: 'rest1', password: 'not-the-password', device, now: clock.now() });
    const unknown = await login({ login: 'nobody', password: WORLD_PASSWORD, device, now: clock.now() });
    expect(wrong.ok ? null : wrong.error).toEqual({ code: 'UNAUTHENTICATED', messageKey: 'identity.login.invalid' });
    expect(unknown.ok ? null : unknown.error).toEqual({ code: 'UNAUTHENTICATED', messageKey: 'identity.login.invalid' });
  });

  it('5 неудач по логину за 15 минут → RATE_LIMITED с временем; после него вход снова открыт (счётчик в базе)', async () => {
    await makeWorld();
    for (let i = 0; i < 5; i += 1) {
      clock.set(minutes(i));
      await login({ login: 'rest1', password: 'wrong-password', device, now: clock.now() });
    }
    clock.set(minutes(6));
    const locked = await login({ login: 'rest1', password: WORLD_PASSWORD, device, now: clock.now() });
    expect(locked.ok ? null : locked.error.code).toBe('RATE_LIMITED');
    expect(locked.ok ? null : locked.error.meta?.retryAt).toBe(minutes(15).toISOString());
    clock.set(minutes(15));
    const open = await login({ login: 'rest1', password: WORLD_PASSWORD, device, now: clock.now() });
    expect(open.ok).toBe(true);
  });

  it('30 неудач с одного IP за 15 минут → RATE_LIMITED и для другого логина', async () => {
    await makeWorld();
    const logins = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
    for (let i = 0; i < 30; i += 1) await login({ login: logins[i % 6], password: 'wrong-password', device, now: clock.now() });
    const r = await login({ login: 'admin', password: WORLD_PASSWORD, device, now: clock.now() });
    expect(r.ok ? null : r.error.code).toBe('RATE_LIMITED');
    const other = await login({ login: 'admin', password: WORLD_PASSWORD, device: { ...device, ip: '10.0.0.2' }, now: clock.now() });
    expect(other.ok).toBe(true);
  });

  it('сессия живёт 30 дней от последней активности; отметка не чаще раза в 10 минут; выход завершает', async () => {
    await makeWorld();
    const r = await login({ login: 'admin', password: WORLD_PASSWORD, device, now: clock.now() });
    const token = r.ok ? r.data.sessionToken : '';
    const hash = createHash('sha256').update(token).digest('hex');
    const lastSeen = async () => (await getDb().select().from(sessions).where(eq(sessions.tokenHash, hash)))[0].lastSeenAt;
    expect(await resolveSession(token, minutes(5))).not.toBeNull();
    expect((await lastSeen()).toISOString()).toBe(START.toISOString());
    expect(await resolveSession(token, minutes(11))).not.toBeNull();
    expect((await lastSeen()).toISOString()).toBe(minutes(11).toISOString());
    const day29 = new Date(minutes(11).getTime() + 29 * 24 * 3600_000);
    expect(await resolveSession(token, day29)).not.toBeNull();
    const day60 = new Date(day29.getTime() + 30 * 24 * 3600_000 + 60_000);
    expect(await resolveSession(token, day60)).toBeNull();
    const r2 = await login({ login: 'admin', password: WORLD_PASSWORD, device, now: clock.now() });
    const token2 = r2.ok ? r2.data.sessionToken : '';
    await logout(token2);
    expect(await resolveSession(token2, clock.now())).toBeNull();
    expect(await resolveSession('garbage', clock.now())).toBeNull();
  });

  it('смена своего пароля: правила те же, снимает «временный», старый пароль больше не подходит', async () => {
    const w = await makeWorld();
    const short = await changeOwnPassword(w.ctx.rest1, { currentPassword: WORLD_PASSWORD, newPassword: 'short' });
    expect(short.ok ? null : short.error.fields).toHaveProperty(['newPassword']);
    const same = await changeOwnPassword(w.ctx.rest1, { currentPassword: WORLD_PASSWORD, newPassword: 'rest1' });
    expect(same.ok).toBe(false);
    const wrong = await changeOwnPassword(w.ctx.rest1, { currentPassword: 'nope-nope-nope', newPassword: 'brand-new-pass' });
    expect(wrong.ok ? null : wrong.error.fields).toHaveProperty(['currentPassword']);
    expect((await changeOwnPassword(w.ctx.rest1, { currentPassword: WORLD_PASSWORD, newPassword: 'brand-new-pass' })).ok).toBe(true);
    expect((await login({ login: 'rest1', password: WORLD_PASSWORD, device, now: clock.now() })).ok).toBe(false);
    const fresh = await login({ login: 'rest1', password: 'brand-new-pass', device, now: clock.now() });
    expect(fresh.ok && fresh.data.mustChangePassword).toBe(false);
    expect(await getSession(fresh.ok ? fresh.data.sessionToken : '', clock.now())).toMatchObject({ mustChangePassword: false });
  });
});
