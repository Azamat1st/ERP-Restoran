import { beforeEach, describe, expect, it } from 'vitest';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { moneyScope, scopeCoversLegalEntity, scopeCoversLocation } from './index';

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
