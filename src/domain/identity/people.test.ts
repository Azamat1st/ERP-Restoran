import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { authAttempts, changeLog, locations, users } from '@/db/schema';
import { clock, withTx } from '@/domain/platform';
import { makeWorld, resetDb, WORLD_PASSWORD, type World } from '@/testkit';
import {
  buildCtx, createUser, createWorker, listUsers, listWorkers, login, resetUserPassword, resetWorkerPin, resolveSession,
  setUserActive, setWorkerActive, updateUser, updateWorker, verifyWorkerPin,
} from './index';

const device = { deviceId: 'dev-1', userAgent: 'vitest', ip: '10.0.0.9' };
const START = new Date('2026-12-04T08:00:00Z');
let w: World;
let n = 0;
const key = () => `key-${(n += 1)}`;
const newUser = (over: Record<string, unknown> = {}): Parameters<typeof createUser>[1] => ({
  idempotencyKey: key(), fullName: 'Новый Человек', login: `user${n}`, role: 'purchaser', locationId: null, locale: 'ru', tempPassword: 'temp-pass-123', ...over,
}) as Parameters<typeof createUser>[1];
const signIn = async (loginName: string, password = WORLD_PASSWORD) => {
  const r = await login({ login: loginName, password, device, now: clock.now() });
  if (!r.ok) throw new Error(r.error.code);
  return r.data;
};
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);

beforeEach(async () => {
  await resetDb();
  clock.set(START);
  w = await makeWorld();
});

describe('buildCtx', () => {
  it('сотрудник — всегда точка учётки, запрос игнорируется; админ — выбранная активная точка или null', async () => {
    const rest1 = (await resolveSession((await signIn('rest1')).sessionToken, clock.now()))!;
    expect((await buildCtx(rest1, clock.now(), w.loc.warehouse)).actingLocationId).toBe(w.loc.rest1);
    const admin = (await resolveSession((await signIn('admin')).sessionToken, clock.now()))!;
    expect((await buildCtx(admin, clock.now(), w.loc.cex)).actingLocationId).toBe(w.loc.cex);
    expect((await buildCtx(admin, clock.now(), null)).actingLocationId).toBeNull();
    expect((await buildCtx(admin, clock.now(), 'not-a-uuid')).actingLocationId).toBeNull();
    await getDb().update(locations).set({ isActive: false }).where(eq(locations.id, w.loc.market));
    expect((await buildCtx(admin, clock.now(), w.loc.market)).actingLocationId).toBeNull();
  });
});

describe('сотрудники (§4, §5)', () => {
  it('роль ↔ точка: менеджер — ресторан или Маркет, приёмщики — свой тип, админ и закупщик — без точки', async () => {
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'point_manager', locationId: w.loc.market })))).toBe('OK');
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'cex_receiver', locationId: w.loc.cex })))).toBe('OK');
    const bad = await createUser(w.ctx.admin, newUser({ role: 'point_manager', locationId: w.loc.warehouse }));
    expect(bad.ok ? null : bad.error.fields).toHaveProperty(['locationId']);
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'warehouse_receiver', locationId: w.loc.cex })))).toBe('VALIDATION');
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'purchaser', locationId: w.loc.rest1 })))).toBe('VALIDATION');
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'cex_receiver', locationId: null })))).toBe('VALIDATION');
    expect(code(await createUser(w.ctx.admin, newUser({ login: 'REST1' })))).toBe('VALIDATION');
  });

  it('новый сотрудник входит с временным паролем и должен его сменить; повтор отправки — та же учётка', async () => {
    const input = newUser({ login: 'zakup3' });
    const first = await createUser(w.ctx.admin, input);
    const again = await createUser(w.ctx.admin, input);
    expect(again.ok && first.ok && again.data.userId).toBe(first.ok && first.data.userId);
    expect(again.ok && again.replayed).toBe(true);
    expect(await getDb().select().from(users).where(eq(users.login, 'zakup3'))).toHaveLength(1);
    expect((await signIn('zakup3', 'temp-pass-123')).mustChangePassword).toBe(true);
    const log = await getDb().select().from(changeLog).where(eq(changeLog.entityId, first.ok ? first.data.userId : ''));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ entity: 'user', action: 'create', actorUserId: w.ctx.admin.actor.userId });
    expect(JSON.stringify(log[0])).not.toMatch(/password|temp-pass/i);
  });

  it('активных админов не больше двух; последнего активного отключить или разжаловать нельзя', async () => {
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'admin' })))).toBe('CONFLICT');
    expect(code(await updateUser(w.ctx.admin, { userId: w.ctx.purchaser.actor.userId, role: 'admin' }))).toBe('CONFLICT');
    expect(code(await setUserActive(w.ctx.admin, { userId: w.ctx.admin2.actor.userId, active: false }))).toBe('OK');
    expect(code(await setUserActive(w.ctx.admin, { userId: w.ctx.admin.actor.userId, active: false }))).toBe('CONFLICT');
    expect(code(await updateUser(w.ctx.admin, { userId: w.ctx.admin.actor.userId, role: 'purchaser' }))).toBe('CONFLICT');
    expect(code(await createUser(w.ctx.admin, newUser({ role: 'admin' })))).toBe('OK');
    expect(code(await setUserActive(w.ctx.admin, { userId: w.ctx.admin2.actor.userId, active: true }))).toBe('CONFLICT');
  });

  it('отключение, смена роли или точки, сброс пароля завершают все сессии сразу; смена имени — нет', async () => {
    const t1 = (await signIn('rest1')).sessionToken;
    expect(code(await updateUser(w.ctx.admin, { userId: w.ctx.rest1.actor.userId, fullName: 'Другое Имя' }))).toBe('OK');
    expect(await resolveSession(t1, clock.now())).not.toBeNull();
    expect(code(await updateUser(w.ctx.admin, { userId: w.ctx.rest1.actor.userId, locationId: w.loc.rest2 }))).toBe('OK');
    expect(await resolveSession(t1, clock.now())).toBeNull();

    const t2 = (await signIn('warehouse')).sessionToken;
    expect(code(await resetUserPassword(w.ctx.admin, { userId: w.ctx.warehouse.actor.userId, tempPassword: 'reset-pass-1' }))).toBe('OK');
    expect(await resolveSession(t2, clock.now())).toBeNull();
    expect((await signIn('warehouse', 'reset-pass-1')).mustChangePassword).toBe(true);

    const t3 = (await signIn('cex')).sessionToken;
    expect(code(await setUserActive(w.ctx.admin, { userId: w.ctx.cex.actor.userId, active: false }))).toBe('OK');
    expect(await resolveSession(t3, clock.now())).toBeNull();
    expect(code(await login({ login: 'cex', password: WORLD_PASSWORD, device, now: clock.now() }))).toBe('UNAUTHENTICATED');

    const t4 = (await signIn('purchaser')).sessionToken;
    expect(code(await updateUser(w.ctx.admin, { userId: w.ctx.purchaser.actor.userId, role: 'point_manager', locationId: w.loc.rest1 }))).toBe('OK');
    expect(await resolveSession(t4, clock.now())).toBeNull();
  });

  it('listUsers: фильтры по роли, точке и активности', async () => {
    const r = await listUsers(w.ctx.admin, { role: 'point_manager' });
    expect(r.ok && r.data.map((u: { login: string }) => u.login).sort()).toEqual(['market', 'rest1', 'rest2']);
    const byLoc = await listUsers(w.ctx.admin, { locationId: w.loc.cex });
    expect(byLoc.ok && byLoc.data.map((u: { login: string }) => u.login)).toEqual(['cex']);
  });
});

describe('работники с PIN (§5)', () => {
  it('работник — цех, склад, ресторан или Маркет; PIN 4–6 цифр; повтор отправки — тот же работник', async () => {
    const input = { idempotencyKey: key(), fullName: 'Новый Работник', locationId: w.loc.cex, pin: '4321' };
    const first = await createWorker(w.ctx.admin, input);
    const again = await createWorker(w.ctx.admin, input);
    expect(first.ok && again.ok && again.data.workerId).toBe(first.ok && first.data.workerId);
    expect(again.ok && again.replayed).toBe(true);
    expect(code(await createWorker(w.ctx.admin, { ...input, idempotencyKey: key(), locationId: w.loc.rest1 }))).toBe('OK');
    expect(code(await createWorker(w.ctx.admin, { ...input, idempotencyKey: key(), locationId: w.loc.market }))).toBe('OK');
    const pin = await createWorker(w.ctx.admin, { ...input, idempotencyKey: key(), pin: '12a4' });
    expect(pin.ok ? null : pin.error.fields).toHaveProperty(['pin']);
    expect(code(await createWorker(w.ctx.admin, { ...input, idempotencyKey: key(), pin: '1234567' }))).toBe('VALIDATION');
  });

  it('verifyWorkerPin: неверный → PIN_INVALID {attemptsLeft}; 5 неудач → RATE_LIMITED {retryAt} на 15 минут; неудача пишется с учёткой и устройством', async () => {
    const loader = w.workers.loader;
    const check = (pin: string) => withTx((tx) => verifyWorkerPin(tx, w.ctx.warehouse, { workerId: loader.id, pin, locationId: w.loc.warehouse }));
    const ok = await check(loader.pin);
    expect(ok.ok && ok.data).toEqual({ workerId: loader.id, fullName: 'Грузчик 1' });
    const first = await check('0000');
    expect(first.ok ? null : first.error).toMatchObject({ code: 'PIN_INVALID', meta: { attemptsLeft: 4 } });
    for (let i = 0; i < 3; i += 1) await check('0000');
    const fifth = await check('0000');
    expect(fifth.ok ? null : fifth.error).toMatchObject({ code: 'RATE_LIMITED', meta: { retryAt: new Date(START.getTime() + 15 * 60_000).toISOString() } });
    expect(code(await check(loader.pin))).toBe('RATE_LIMITED');
    const fails = await getDb().select().from(authAttempts).where(and(eq(authAttempts.kind, 'pin'), eq(authAttempts.success, false)));
    expect(fails).toHaveLength(5);
    expect(fails[0]).toMatchObject({ subject: loader.id, actorUserId: w.ctx.warehouse.actor.userId, deviceId: 'test-device' });
    const workers = await listWorkers(w.ctx.admin, { locationId: w.loc.warehouse });
    expect(workers.ok && workers.data[0].pinLockedUntil).toBe(new Date(START.getTime() + 15 * 60_000).toISOString());
    clock.set(new Date(START.getTime() + 16 * 60_000));
    expect(code(await check(loader.pin))).toBe('OK');
  });

  it('отключённый работник и работник чужой точки PIN не подтверждают; сброс PIN админом', async () => {
    const cexWorker = w.workers.cexWorkers[0];
    const atWarehouse = await withTx((tx) => verifyWorkerPin(tx, w.ctx.warehouse, { workerId: cexWorker.id, pin: cexWorker.pin, locationId: w.loc.warehouse }));
    expect(code(atWarehouse)).toBe('FORBIDDEN');
    expect(code(await resetWorkerPin(w.ctx.admin, { workerId: cexWorker.id, pin: '98765' }))).toBe('OK');
    const verify = (pin: string) => withTx((tx) => verifyWorkerPin(tx, w.ctx.cex, { workerId: cexWorker.id, pin, locationId: w.loc.cex }));
    expect(code(await verify(cexWorker.pin))).toBe('PIN_INVALID');
    expect(code(await verify('98765'))).toBe('OK');
    expect(code(await setWorkerActive(w.ctx.admin, { workerId: cexWorker.id, active: false }))).toBe('OK');
    expect(code(await verify('98765'))).toBe('FORBIDDEN');
    expect(code(await updateWorker(w.ctx.admin, { workerId: cexWorker.id, locationId: w.loc.rest1 }))).toBe('OK');
    expect(code(await updateWorker(w.ctx.admin, { workerId: cexWorker.id, locationId: w.loc.cex }))).toBe('OK');
    expect(code(await updateWorker(w.ctx.admin, { workerId: cexWorker.id, fullName: 'Переименован', locationId: w.loc.warehouse }))).toBe('OK');
  });

  it('listWorkers: приёмщику — только своей точки, чужая — FORBIDDEN; закупщику — FORBIDDEN', async () => {
    const own = await listWorkers(w.ctx.warehouse, {});
    expect(own.ok && own.data.map((x: { fullName: string }) => x.fullName)).toEqual(['Грузчик 1']);
    expect(code(await listWorkers(w.ctx.warehouse, { locationId: w.loc.cex }))).toBe('FORBIDDEN');
    expect(code(await listWorkers(w.ctx.purchaser, {}))).toBe('FORBIDDEN');
    const cex = await listWorkers(w.ctx.cex, { active: true });
    expect(cex.ok && cex.data).toHaveLength(3);
  });
});

describe('FORBIDDEN для чужой роли', () => {
  it.each(['purchaser', 'rest1', 'warehouse'] as const)('%s не управляет людьми', async (who) => {
    const ctx = w.ctx[who];
    const uid = w.ctx.rest2.actor.userId;
    const wid = w.workers.loader.id;
    const results = await Promise.all([
      createUser(ctx, newUser()), updateUser(ctx, { userId: uid, fullName: 'X' }), resetUserPassword(ctx, { userId: uid, tempPassword: 'temp-pass-999' }),
      setUserActive(ctx, { userId: uid, active: false }), listUsers(ctx, {}),
      createWorker(ctx, { idempotencyKey: key(), fullName: 'X', locationId: w.loc.cex, pin: '1111' }), updateWorker(ctx, { workerId: wid, fullName: 'X' }),
      resetWorkerPin(ctx, { workerId: wid, pin: '1111' }), setWorkerActive(ctx, { workerId: wid, active: false }),
    ]);
    expect(results.map(code)).toEqual(Array(9).fill('FORBIDDEN'));
  });
});
