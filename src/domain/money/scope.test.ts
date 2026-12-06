import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, moneyPlaces } from '@/db/schema';
import { withTx } from '@/domain/platform';
import type { Actor } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { ensurePlace, getWhereMoney, moneyScope, scopeCoversLegalEntity, scopeCoversLocation, type PlaceRef } from './index';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('moneyScope (M.3.8)', () => {
  it('учредитель и гл. бухгалтер видят всё', () => {
    expect(moneyScope(w.ctx.admin.actor)).toEqual({ all: true });
    expect(moneyScope(w.ctx.chief.actor)).toEqual({ all: true });
  });

  it('управляющий — своя точка; чужая не входит даже по id', () => {
    const scope = moneyScope(w.ctx.rest1.actor);
    expect(scope).toEqual({ locationIds: [w.loc.rest1] });
    expect(scopeCoversLocation(scope, w.loc.rest1)).toBe(true);
    expect(scopeCoversLocation(scope, w.loc.rest2)).toBe(false);
    expect(scopeCoversLocation(scope, null)).toBe(false);
  });

  it('менеджер кассы — обслуживаемые точки и только наличные: cashman — все рестораны и Маркет, cashman2 — только rest1', () => {
    expect(moneyScope(w.ctx.cashman.actor)).toEqual({ locationIds: [w.loc.rest1, w.loc.rest2, w.loc.market], cashOnly: true });
    const narrow = moneyScope(w.ctx.cashman2.actor);
    expect(narrow).toEqual({ locationIds: [w.loc.rest1], cashOnly: true });
    expect(scopeCoversLocation(narrow, w.loc.rest2)).toBe(false);
    expect(scopeCoversLocation(narrow, w.loc.warehouse)).toBe(false);
  });

  it('бух. по ИП — только свои ИП и только официальная часть; ИП соседа не входит', () => {
    const scope = moneyScope(w.ctx.ipacc.actor);
    expect(scope).toEqual({ legalEntityIds: [MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, MONEY_WORLD_LEGAL_ENTITY_IDS.ip2], officialOnly: true });
    expect(scopeCoversLegalEntity(scope, MONEY_WORLD_LEGAL_ENTITY_IDS.ip2)).toBe(true);
    expect(scopeCoversLegalEntity(scope, MONEY_WORLD_LEGAL_ENTITY_IDS.ip3)).toBe(false);
    expect(scopeCoversLegalEntity(moneyScope(w.ctx.ipacc2.actor), MONEY_WORLD_LEGAL_ENTITY_IDS.ip3)).toBe(true);
    expect(scopeCoversLocation(scope, w.loc.rest1)).toBe(false);
  });

  it('закупщик — свой подотчёт; приёмщики склада и цеха — денег нет', () => {
    expect(moneyScope(w.ctx.purchaser.actor)).toEqual({ ownAdvance: w.ctx.purchaser.actor.userId });
    expect(moneyScope(w.ctx.warehouse.actor)).toBeNull();
    expect(moneyScope(w.ctx.cex.actor)).toBeNull();
  });
});

// Таск 35 (ревью 04): две записи одного правила — TS `moneyScope` и SQL-фильтр «Где деньги» — дают одно и то же множество мест для каждой роли мира.
describe('moneyScope и SQL-область «Где деньги» совпадают', () => {
  const NOW = new Date('2026-12-04T07:00:00Z');

  /** Эталон из `moneyScope` и его `scopeCovers*`: что видит актор среди мест (только документация области, не копия SQL). */
  const visibleByScope = (actor: Actor, place: typeof moneyPlaces.$inferSelect): boolean => {
    const scope = moneyScope(actor);
    if (!scope) return false;
    if ('all' in scope) return true;
    if ('locationIds' in scope) {
      const tillOrEncashment = (place.kind === 'point_till' || place.kind === 'transit_encashment') && scopeCoversLocation(scope, place.locationId);
      return tillOrEncashment || (Boolean(scope.cashOnly) && place.kind === 'manager_cash' && place.userId === actor.userId);
    }
    if ('legalEntityIds' in scope) return place.kind === 'bank_account' && scopeCoversLegalEntity(scope, place.legalEntityId);
    return place.kind === 'advance' && place.userId === scope.ownAdvance;
  };

  it('для каждой роли мира множество мест из SQL равно множеству по moneyScope', async () => {
    const accounts = await getDb().select().from(bankAccounts);
    const refs: PlaceRef[] = [
      ...[w.loc.rest1, w.loc.rest2, w.loc.market].flatMap((locationId) => [{ kind: 'point_till' as const, locationId }, { kind: 'transit_encashment' as const, locationId }]),
      { kind: 'main_cash' },
      ...[w.ctx.cashman, w.ctx.cashman2, w.ctx.rest1].map((c) => ({ kind: 'manager_cash' as const, userId: c.actor.userId })),
      ...[w.ctx.purchaser, w.ctx.purchaser2].map((c) => ({ kind: 'advance' as const, userId: c.actor.userId })),
      ...accounts.map((a) => ({ kind: 'bank_account' as const, refId: a.id, legalEntityId: a.legalEntityId })),
      { kind: 'transit_terminal', refId: accounts[0].id }, { kind: 'transit_aggregator', refId: accounts[0].id },
    ];
    for (const ref of refs) await withTx((tx) => ensurePlace(tx, ref, NOW));
    const places = await getDb().select().from(moneyPlaces);
    expect(places.length).toBe(refs.length);
    for (const [who, ctx] of Object.entries(w.ctx)) {
      const expected = places.filter((p) => visibleByScope(ctx.actor, p)).map((p) => p.id).sort();
      const res = await getWhereMoney(ctx);
      const actual = res.ok ? res.data.groups.flatMap((g) => g.places.map((p) => p.placeId)).sort() : [];
      expect(actual, who).toEqual(expected);
    }
  });
});
