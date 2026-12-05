import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { sessions, userLocations, users } from '@/db/schema';
import { createUser, disableAndTransfer, getSession, listMySessions, login, revokeAllSessions, setServedLocations } from './index';
import { clock } from '@/domain/platform/clock';
import type { Ctx } from '@/domain/platform/types';
import { makeWorld, resetDb, type World, WORLD_PASSWORD } from '@/testkit';

let w: World;
const device = { deviceId: 'dev-t02', userAgent: 'vitest', ip: '10.0.0.2' };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const served = async (userId: string) => (await getDb().select().from(userLocations).where(eq(userLocations.userId, userId))).map((r) => r.locationId).sort();

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('setServedLocations (M-1)', () => {
  it('учредитель задаёт точки менеджера кассы; остальные — FORBIDDEN, даже гл. бухгалтер и управляющий точки', async () => {
    const target = w.ctx.cashman.actor.userId;
    for (const ctx of [w.ctx.chief, w.ctx.rest1, w.ctx.cashman, w.ctx.purchaser]) {
      expect(code(await setServedLocations(ctx, { userId: target, locationIds: [w.loc.rest1] }))).toBe('FORBIDDEN');
    }
    expect(code(await setServedLocations(w.ctx.admin, { userId: target, locationIds: [w.loc.rest2, w.loc.market] }))).toBe('OK');
    expect(await served(target)).toEqual([w.loc.rest2, w.loc.market].sort());
    expect(code(await setServedLocations(w.ctx.admin, { userId: target, locationIds: [] }))).toBe('OK');
    expect(await served(target)).toEqual([]);
  });

  it('только менеджеру кассы и только рестораны с Маркетом', async () => {
    expect(code(await setServedLocations(w.ctx.admin, { userId: w.ctx.rest1.actor.userId, locationIds: [w.loc.rest1] }))).toBe('VALIDATION');
    expect(code(await setServedLocations(w.ctx.admin, { userId: w.ctx.cashman.actor.userId, locationIds: [w.loc.warehouse] }))).toBe('VALIDATION');
  });

  it('вход менеджера кассы несёт список: пустой выбор = все активные рестораны и Маркет, выбранный — только он', async () => {
    const all = await login({ login: 'cashman', password: WORLD_PASSWORD, device, now: clock.now() });
    const narrow = await login({ login: 'cashman2', password: WORLD_PASSWORD, device, now: clock.now() });
    const read = async (r: Awaited<ReturnType<typeof login>>) => (await getSession(r.ok ? r.data.sessionToken : '', clock.now()))?.actor.servedLocationIds;
    expect((await read(all))?.slice().sort()).toEqual([w.loc.rest1, w.loc.rest2, w.loc.market].sort());
    expect(await read(narrow)).toEqual([w.loc.rest1]);
  });
});

describe('область менеджера кассы при деактивации точки', () => {
  it('единственная выбранная точка деактивирована → область пустая, а не «все»; чужая касса — FORBIDDEN', async () => {
    const { locations } = await import('@/db/schema');
    await getDb().update(locations).set({ isActive: false }).where(eq(locations.id, w.loc.rest1));
    const r = await login({ login: 'cashman2', password: WORLD_PASSWORD, device, now: clock.now() });
    const actor = (await getSession(r.ok ? r.data.sessionToken : '', clock.now()))!.actor;
    expect(actor.servedLocationIds).toEqual([]);
    const { can } = await import('./index');
    const { moneyScope } = await import('@/domain/money');
    expect(can(actor, 'cash.pickup.create', { locationId: w.loc.rest2 })).toBe(false);
    expect(moneyScope(actor)).toEqual({ locationIds: [], cashOnly: true });
  });
});

describe('disableAndTransfer (M-3)', () => {
  const make = async (role: 'cash_manager' | 'chief_accountant', locationIds: string[]): Promise<{ id: string }> => {
    const created = await createUser(w.ctx.admin, { idempotencyKey: `k-${role}-${locationIds.length}`, fullName: 'Новый', login: `new.${role}.${locationIds.length}`,
      role, locationId: null, locale: 'ru', tempPassword: 'temp-pass-123' });
    if (!created.ok) throw new Error(JSON.stringify(created));
    if (role === 'cash_manager') await setServedLocations(w.ctx.admin, { userId: created.data.userId, locationIds });
    return { id: created.data.userId };
  };

  it('учётка неактивна, сессии отозваны, точки у выбранного той же роли (объединение)', async () => {
    const from = w.ctx.cashman2.actor.userId; // rest1
    const to = (await make('cash_manager', [w.loc.rest2])).id;
    expect(code(await disableAndTransfer(w.ctx.admin, { fromUserId: from, toUserId: to }))).toBe('OK');
    const [row] = await getDb().select().from(users).where(eq(users.id, from));
    expect(row.isActive).toBe(false);
    const open = (await getDb().select().from(sessions).where(eq(sessions.userId, from))).filter((s) => s.revokedAt === null);
    expect(open).toHaveLength(0);
    expect(await served(to)).toEqual([w.loc.rest1, w.loc.rest2].sort());
    expect(await served(from)).toEqual([]);
  });

  it('«все точки» у прежнего даёт «все» новому', async () => {
    const to = (await make('cash_manager', [w.loc.rest2])).id;
    expect(code(await disableAndTransfer(w.ctx.admin, { fromUserId: w.ctx.cashman.actor.userId, toUserId: to }))).toBe('OK');
    expect(await served(to)).toEqual([]);
  });

  it('другая роль и неактивный получатель — VALIDATION; не учредитель — FORBIDDEN; действие остаётся в журнале', async () => {
    expect(code(await disableAndTransfer(w.ctx.admin, { fromUserId: w.ctx.cashman.actor.userId, toUserId: w.ctx.chief.actor.userId }))).toBe('VALIDATION');
    const to = (await make('chief_accountant', [])).id;
    expect(code(await disableAndTransfer(w.ctx.chief, { fromUserId: w.ctx.chief.actor.userId, toUserId: to }))).toBe('FORBIDDEN');
    expect(code(await disableAndTransfer(w.ctx.admin, { fromUserId: w.ctx.chief.actor.userId, toUserId: to }))).toBe('OK');
    const { changeLog } = await import('@/db/schema');
    const log = await getDb().select().from(changeLog).where(eq(changeLog.action, 'disable_and_transfer'));
    expect(log).toHaveLength(1);
    expect(log[0].entityId).toBe(w.ctx.chief.actor.userId);
  });
});

describe('«Входы и устройства» (M-4)', () => {
  const asSession = async (login_: string): Promise<Ctx> => {
    const r = await login({ login: login_, password: WORLD_PASSWORD, device, now: clock.now() });
    const s = await getSession(r.ok ? r.data.sessionToken : '', clock.now());
    return { actor: s!.actor, now: clock.now(), actingLocationId: null };
  };

  it('свои сессии с текущей отметкой; «выйти со всех» оставляет только текущую', async () => {
    await asSession('ipacc');
    const current = await asSession('ipacc');
    const list = await listMySessions(current);
    expect(list.ok && list.data.filter((s) => s.isCurrent)).toHaveLength(1);
    const before = list.ok ? list.data.length : 0;
    expect(before).toBeGreaterThanOrEqual(3); // две новых и одна из мира
    const out = await revokeAllSessions(current);
    expect(out.ok && out.data.revoked).toBe(before - 1);
    const after = await listMySessions(current);
    expect(after.ok && after.data.map((s) => s.id)).toEqual([current.actor.sessionId]);
  });

  it('чужие сессии — только учредитель; остальным FORBIDDEN, даже гл. бухгалтеру', async () => {
    const target = w.ctx.ipacc.actor.userId;
    expect(code(await listMySessions(w.ctx.chief, { userId: target }))).toBe('FORBIDDEN');
    expect(code(await revokeAllSessions(w.ctx.chief, { userId: target }))).toBe('FORBIDDEN');
    expect(code(await listMySessions(w.ctx.admin, { userId: target }))).toBe('OK');
    const done = await revokeAllSessions(w.ctx.admin, { userId: target });
    expect(done.ok && done.data.revoked).toBeGreaterThanOrEqual(1);
    const left = await listMySessions(w.ctx.admin, { userId: target });
    expect(left.ok && left.data).toHaveLength(0);
  });
});
