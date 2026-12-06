import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, locations } from '@/db/schema';
import { postOpeningBalance, setLocationLegalEntities } from '@/domain/money';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { cancelPlannedPayment, createPlannedPayment, getPointForecast, listPlannedPayments } from './index';

// Таск 20 (R49, R50): плановый платёж «точка или вся сеть» и прогноз денег точки на 7 / 14 / 30 дней.
let w: World;
const T0 = new Date('2026-12-06T07:00:00Z'); // воскресенье 06.12 — «сегодня» в поясе бизнеса
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey ?? ''}`);
  return r.data;
};
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error?.code);
const plan = (ctx: Ctx, extra: { locationId?: Id | null; dueDate?: string; amount?: number; title?: string; direction?: 'out' | 'in' } = {}) =>
  createPlannedPayment(ctx, { idempotencyKey: randomUUID(), direction: 'out', dueDate: '2026-12-09', amount: 15_000_00, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, title: 'Аренда', ...extra });
const titles = (rows: { title: string }[]) => rows.map((r) => r.title).sort();
const accountOf = async (legalEntityId: Id): Promise<Id> => (await getDb().select({ id: bankAccounts.id }).from(bankAccounts).where(eq(bankAccounts.legalEntityId, legalEntityId)).limit(1))[0].id;
const deposit = async (place: Parameters<typeof postOpeningBalance>[1]['place'], amount: number) =>
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place, amount }));

describe('плановый платёж: точка или вся сеть (R49)', () => {
  it('создаётся с точкой; без точки — вся сеть; права прежние (debts.pay)', async () => {
    const point = must(await plan(w.ctx.chief, { locationId: w.loc.rest1, title: 'Аренда ресторана' }));
    must(await plan(w.ctx.admin, { title: 'Налог УСН' }));
    for (const who of [w.ctx.rest1, w.ctx.purchaser, w.ctx.cashman, w.ctx.ipacc]) expect(code(await plan(who, { locationId: w.loc.rest1 }))).toBe('FORBIDDEN');
    const all = must(await listPlannedPayments(w.ctx.chief));
    expect(all.open.find((r) => r.id === point.id)).toMatchObject({ locationId: w.loc.rest1, location: expect.any(String) });
    expect(all.open.find((r) => r.title === 'Налог УСН')).toMatchObject({ locationId: null, location: null });
    expect(all.outTotal).toBe(30_000_00);
  });

  it('несуществующая или неактивная точка — VALIDATION founders.err.locationNotFound', async () => {
    expect(await plan(w.ctx.chief, { locationId: randomUUID() })).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'founders.err.locationNotFound' } });
    await getDb().update(locations).set({ isActive: false }).where(eq(locations.id, w.loc.rest2));
    expect(await plan(w.ctx.chief, { locationId: w.loc.rest2 })).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'founders.err.locationNotFound' } });
  });

  it('с выбранной точкой — блок «Платежи точки» и общий список с общесетевыми; платёж без точки виден у любой точки, чужой точки — нет', async () => {
    must(await plan(w.ctx.chief, { locationId: w.loc.rest1, title: 'Аренда ресторана 1' }));
    must(await plan(w.ctx.chief, { locationId: w.loc.rest2, title: 'Аренда ресторана 2', amount: 7_000_00 }));
    must(await plan(w.ctx.chief, { title: 'Налог УСН', amount: 3_000_00 }));
    must(await plan(w.ctx.chief, { title: 'Возврат займа', direction: 'in', amount: 2_000_00 }));
    const one = must(await listPlannedPayments(w.ctx.chief, { locationId: w.loc.rest1 }));
    expect(titles(one.point?.open ?? [])).toEqual(['Аренда ресторана 1']);
    expect(titles(one.open)).toEqual(['Аренда ресторана 1', 'Возврат займа', 'Налог УСН']);
    expect(one.point).toMatchObject({ outTotal: 15_000_00, inTotal: 0 });
    expect(one).toMatchObject({ outTotal: 18_000_00, inTotal: 2_000_00 });
    const two = must(await listPlannedPayments(w.ctx.chief, { locationId: w.loc.rest2 }));
    expect(titles(two.point?.open ?? [])).toEqual(['Аренда ресторана 2']);
    expect(titles(two.open)).toEqual(['Аренда ресторана 2', 'Возврат займа', 'Налог УСН']);
    expect(must(await listPlannedPayments(w.ctx.chief)).point).toBeNull();
    expect(code(await listPlannedPayments(w.ctx.rest1, { locationId: w.loc.rest1 }))).toBe('FORBIDDEN');
  });
});

describe('прогноз денег точки (R50)', () => {
  it('касса 10 000, платёж точки 15 000 через 3 дня → «не хватит 09.12: «Аренда», не хватает 5 000»; общесетевые — отдельно', async () => {
    await deposit({ kind: 'point_till', locationId: w.loc.rest1 }, 10_000_00);
    must(await plan(w.ctx.chief, { locationId: w.loc.rest1 }));
    must(await plan(w.ctx.chief, { title: 'Налог УСН', dueDate: '2026-12-07', amount: 1_000_00 }));
    must(await plan(w.ctx.chief, { locationId: w.loc.rest2, title: 'Аренда ресторана 2', dueDate: '2026-12-07', amount: 1_000_00 }));
    const f = must(await getPointForecast(w.ctx.chief, { locationId: w.loc.rest1, days: 7 }));
    expect(f).toMatchObject({ today: '2026-12-06', days: 7, start: { till: 10_000_00, encashment: 0, accounts: [], total: 10_000_00 } });
    expect(f.series.map((d) => d.date)).toEqual(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
    expect(f.series.map((d) => d.balance)).toEqual([10_000_00, 10_000_00, 10_000_00, -5_000_00, -5_000_00, -5_000_00, -5_000_00]);
    expect(f.series[3].events).toEqual([{ title: 'Аренда', direction: 'out', amount: 15_000_00 }]);
    expect(f.shortfall).toEqual({ date: '2026-12-09', amount: 5_000_00, title: 'Аренда' });
    expect(titles(f.network)).toEqual(['Налог УСН']);
  });

  it('деньги точки: касса и инкассация в пути; счёт ИП только этой точки входит, общего ИП — нет', async () => {
    const { ip1, ip3 } = MONEY_WORLD_LEGAL_ENTITY_IDS;
    must(await setLocationLegalEntities(w.ctx.admin, { locationId: w.loc.rest1, legalEntityIds: [ip1, ip3] }));
    must(await setLocationLegalEntities(w.ctx.admin, { locationId: w.loc.rest2, legalEntityIds: [ip3] }));
    await deposit({ kind: 'point_till', locationId: w.loc.rest1 }, 10_000_00);
    await deposit({ kind: 'transit_encashment', locationId: w.loc.rest1 }, 500_00);
    await deposit({ kind: 'point_till', locationId: w.loc.rest2 }, 99_000_00);
    await deposit({ kind: 'bank_account', refId: await accountOf(ip1), legalEntityId: ip1 }, 2_000_00);
    await deposit({ kind: 'bank_account', refId: await accountOf(ip3), legalEntityId: ip3 }, 7_000_00);
    const f = must(await getPointForecast(w.ctx.admin, { locationId: w.loc.rest1, days: 14 }));
    expect(f.start).toMatchObject({ till: 10_000_00, encashment: 500_00, total: 12_500_00 });
    expect(f.start.accounts).toEqual([{ legalEntityId: ip1, legalEntity: '[демо] ИП-1', balance: 2_000_00 }]);
    expect(f.series).toHaveLength(14);
    expect(f.shortfall).toBeNull();
  });

  it('просроченный открытый платёж ложится на сегодня; поступление прибавляется; за горизонтом и отменённые — не входят', async () => {
    await deposit({ kind: 'point_till', locationId: w.loc.rest1 }, 10_000_00);
    must(await plan(w.ctx.chief, { locationId: w.loc.rest1, title: 'Просроченный', dueDate: '2026-12-01', amount: 4_000_00 }));
    must(await plan(w.ctx.chief, { locationId: w.loc.rest1, title: 'Поступление', direction: 'in', dueDate: '2026-12-08', amount: 1_000_00 }));
    must(await plan(w.ctx.chief, { locationId: w.loc.rest1, title: 'Через месяц', dueDate: '2026-12-25', amount: 20_000_00 }));
    const cancelled = must(await plan(w.ctx.chief, { locationId: w.loc.rest1, title: 'Отменённый', dueDate: '2026-12-07', amount: 50_000_00 }));
    must(await cancelPlannedPayment(w.ctx.chief, { id: cancelled.id, reason: 'платёж не нужен' }));
    const week = must(await getPointForecast(w.ctx.chief, { locationId: w.loc.rest1, days: 7 }));
    expect(week.series[0]).toMatchObject({ date: '2026-12-06', balance: 6_000_00, events: [{ title: 'Просроченный', direction: 'out', amount: 4_000_00 }] });
    expect(week.series[2]).toMatchObject({ date: '2026-12-08', balance: 7_000_00 });
    expect(week.shortfall).toBeNull();
    const month = must(await getPointForecast(w.ctx.chief, { locationId: w.loc.rest1, days: 30 }));
    expect(month.shortfall).toEqual({ date: '2026-12-25', amount: 13_000_00, title: 'Через месяц' });
  });

  it('days не из 7 / 14 / 30 — VALIDATION; неизвестная или неактивная точка — NOT_FOUND; без права debts.pay — FORBIDDEN', async () => {
    expect(code(await getPointForecast(w.ctx.chief, { locationId: w.loc.rest1, days: 10 as never }))).toBe('VALIDATION');
    expect(code(await getPointForecast(w.ctx.chief, { locationId: randomUUID(), days: 7 }))).toBe('NOT_FOUND');
    await getDb().update(locations).set({ isActive: false }).where(eq(locations.id, w.loc.rest2));
    expect(code(await getPointForecast(w.ctx.chief, { locationId: w.loc.rest2, days: 7 }))).toBe('NOT_FOUND');
    for (const who of [w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc, w.ctx.purchaser]) expect(code(await getPointForecast(who, { locationId: w.loc.rest1, days: 7 }))).toBe('FORBIDDEN');
  });
});
