import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { moneyDocs } from '@/db/schema';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import { getWhereMoney, postOpeningBalance, requestClosedEdit, decideClosedEdit, type WhereMoney } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:00:00Z');
const BANK_REF = randomUUID();
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

const open = (ctx = w.ctx.chief, place: Parameters<typeof postOpeningBalance>[1]['place'], amount: number, key = randomUUID()) =>
  postOpeningBalance(ctx, { idempotencyKey: key, place, amount });
const where = async (ctx = w.ctx.chief, asOf?: string): Promise<WhereMoney> => {
  const r = await getWhereMoney(ctx, { asOf });
  if (!r.ok) throw new Error(`getWhereMoney: ${r.error.code}`);
  return r.data;
};
const kinds = (m: WhereMoney) => m.groups.map((g) => g.kind).sort();

async function seed() {
  await open(w.ctx.chief, { kind: 'point_till', locationId: w.loc.rest1 }, 100_000);
  await open(w.ctx.chief, { kind: 'point_till', locationId: w.loc.rest2 }, 70_000);
  await open(w.ctx.chief, { kind: 'main_cash' }, 1_000_000);
  await open(w.ctx.chief, { kind: 'manager_cash', userId: w.ctx.cashman.actor.userId }, 30_000);
  await open(w.ctx.chief, { kind: 'advance', userId: w.ctx.purchaser.actor.userId }, 20_000);
  await open(w.ctx.chief, { kind: 'advance', userId: w.ctx.purchaser2.actor.userId }, 5_000);
  await open(w.ctx.chief, { kind: 'bank_account', refId: BANK_REF, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 }, 400_000);
  await open(w.ctx.chief, { kind: 'bank_account', refId: randomUUID(), legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip3 }, 90_000);
}

describe('начальные остатки', () => {
  it('повтор ключа тем же автором отдаёт тот же документ, второй документ не создаётся', async () => {
    const key = randomUUID();
    const first = await open(w.ctx.chief, { kind: 'main_cash' }, 500_000, key);
    const second = await open(w.ctx.chief, { kind: 'main_cash' }, 500_000, key);
    expect(first.ok && second.ok && first.data.docId === second.data.docId).toBe(true);
    expect(second.ok && second.replayed).toBe(true);
    expect(await getDb().select().from(moneyDocs)).toHaveLength(1);
    expect((await where()).total).toBe(500_000);
  });

  it('тот же ключ от другого автора — CONFLICT', async () => {
    const key = randomUUID();
    await open(w.ctx.chief, { kind: 'main_cash' }, 500_000, key);
    const other = await open(w.ctx.admin, { kind: 'main_cash' }, 500_000, key);
    expect(!other.ok && other.error).toMatchObject({ code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' });
  });

  it('второй документ на то же место — CONFLICT openingExists, остаток не меняется', async () => {
    await open(w.ctx.chief, { kind: 'point_till', locationId: w.loc.rest1 }, 100_000);
    const again = await open(w.ctx.chief, { kind: 'point_till', locationId: w.loc.rest1 }, 50_000);
    expect(!again.ok && again.error).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.openingExists' });
    expect((await where()).total).toBe(100_000);
  });

  it('несуществующая точка — NOT_FOUND, нулевая и дробная сумма — VALIDATION', async () => {
    const missing = await open(w.ctx.chief, { kind: 'point_till', locationId: randomUUID() }, 1000);
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');
    const zero = await open(w.ctx.chief, { kind: 'main_cash' }, 0);
    expect(!zero.ok && zero.error.code).toBe('VALIDATION');
    const frac = await open(w.ctx.chief, { kind: 'main_cash' }, 10.5);
    expect(!frac.ok && frac.error.code).toBe('VALIDATION');
  });

  it('своя роль (гл. бухгалтер, учредитель) — да, чужая — FORBIDDEN', async () => {
    expect((await open(w.ctx.admin, { kind: 'main_cash' }, 1000)).ok).toBe(true);
    for (const ctx of [w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc, w.ctx.purchaser, w.ctx.warehouse]) {
      const r = await open(ctx, { kind: 'point_till', locationId: w.loc.rest2 }, 1000);
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });
});

describe('«Где деньги»', () => {
  it('учредитель и гл. бухгалтер видят сумму всех мест по видам', async () => {
    await seed();
    for (const ctx of [w.ctx.chief, w.ctx.admin]) {
      const m = await where(ctx);
      expect(m.total).toBe(100_000 + 70_000 + 1_000_000 + 30_000 + 20_000 + 5_000 + 400_000 + 90_000);
      expect(m.groups.find((g) => g.kind === 'point_till')?.total).toBe(170_000);
      expect(m.groups.find((g) => g.kind === 'bank_account')?.places).toHaveLength(2);
    }
  });

  it('управляющий видит только кассу своей точки', async () => {
    await seed();
    const m = await where(w.ctx.rest1);
    expect(kinds(m)).toEqual(['point_till']);
    expect(m.total).toBe(100_000);
    expect(m.groups[0].places[0].locationId).toBe(w.loc.rest1);
  });

  it('менеджер кассы — наличные обслуживаемых точек и свои деньги, чужая точка не видна', async () => {
    await seed();
    const own = await where(w.ctx.cashman2);
    expect(own.groups.flatMap((g) => g.places.map((p) => p.locationId)).filter(Boolean)).toEqual([w.loc.rest1]);
    expect(own.total).toBe(100_000);
    const all = await where(w.ctx.cashman);
    expect(kinds(all)).toEqual(['manager_cash', 'point_till']);
    expect(all.total).toBe(100_000 + 70_000 + 30_000);
  });

  it('бухгалтер по ИП видит только счета своих ИП, чужой ИП не виден', async () => {
    await seed();
    const m1 = await where(w.ctx.ipacc);
    expect(kinds(m1)).toEqual(['bank_account']);
    expect(m1.total).toBe(400_000);
    expect((await where(w.ctx.ipacc2)).total).toBe(90_000);
  });

  it('закупщик видит только свой подотчёт', async () => {
    await seed();
    const m = await where(w.ctx.purchaser);
    expect(kinds(m)).toEqual(['advance']);
    expect(m.total).toBe(20_000);
    expect((await where(w.ctx.purchaser2)).total).toBe(5_000);
  });

  it('пустая область даёт ноль мест, а не все; роль без денег — FORBIDDEN', async () => {
    await open(w.ctx.chief, { kind: 'bank_account', refId: randomUUID(), legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip2 }, 10_000);
    await open(w.ctx.chief, { kind: 'main_cash' }, 10_000);
    const empty = await where(w.ctx.ipacc2);
    expect(empty).toMatchObject({ total: 0, groups: [] });
    const noEntities = { ...w.ctx.ipacc, actor: { ...w.ctx.ipacc.actor, legalEntityIds: [] } };
    const noPoints = { ...w.ctx.cashman, actor: { ...w.ctx.cashman.actor, servedLocationIds: [] } };
    expect(await where(noEntities)).toMatchObject({ total: 0, groups: [] });
    expect(await where(noPoints)).toMatchObject({ total: 0, groups: [] });
    expect((await where(w.ctx.purchaser)).groups).toEqual([]);
    for (const ctx of [w.ctx.warehouse, w.ctx.cex]) {
      const r = await getWhereMoney(ctx, {});
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });

  it('остаток на дату считает только движения не позже неё', async () => {
    await open(w.ctx.chief, { kind: 'main_cash' }, 500_000);
    expect((await where(w.ctx.chief, '2026-12-04T06:00:00Z')).total).toBe(0);
    expect((await where(w.ctx.chief, '2026-12-04T08:00:00Z')).total).toBe(500_000);
    const bad = await getWhereMoney(w.ctx.chief, { asOf: 'не дата' });
    expect(!bad.ok && bad.error.code).toBe('VALIDATION');
  });
});

describe('правка закрытого: своя роль — да, чужая — FORBIDDEN', () => {
  const request = (ctx: typeof w.ctx.chief) => requestClosedEdit(ctx, { idempotencyKey: randomUUID(), kind: 'day', scopeKey: w.loc.rest1, periodKey: '2026-12-03', reason: 'ошибка в смене' });
  it('просьба: роли без права получают FORBIDDEN до обращения к периоду', async () => {
    for (const ctx of [w.ctx.warehouse, w.ctx.purchaser, w.ctx.ipacc, w.ctx.cashman]) {
      const r = await request(ctx);
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
    const open_ = await request(w.ctx.chief);
    expect(!open_.ok && open_.error.messageKey).toBe('money.err.periodNotClosed');
  });

  it('решение: не-учредитель получает FORBIDDEN', async () => {
    const r = await decideClosedEdit(w.ctx.chief, { requestId: randomUUID(), decision: 'approved' });
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
  });
});
