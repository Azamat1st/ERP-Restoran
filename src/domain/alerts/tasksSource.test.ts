import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildCtx, registerAccountantResolver } from '@/domain/identity';
import { clock } from '@/domain/platform/clock';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { countMyTasks, listMyTasks } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { raise, registerAlertType } from './index';
import { alertTypeDef } from './registry';

const registerOnce = (def: Parameters<typeof registerAlertType>[0]) => { if (!alertTypeDef(def.type)) registerAlertType(def); };
registerOnce({ type: 'cash_discrepancy', actions: [{ id: 'write_off', labelKey: 'alerts.action.write_off' }] });
registerOnce({ type: 'hr_document_due', actions: [{ id: 'done', labelKey: 'alerts.action.done' }] });

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const raiseAt = (over: Parameters<typeof raise>[1]) => withTx((tx) => raise(tx, over));

/** Строки источника `alerts.open` у человека: «вид:группа». */
async function mine(ctx: Ctx, group?: 'decide' | 'info'): Promise<string[]> {
  const res = await listMyTasks(ctx, { source: 'alerts.open', ...(group ? { group } : {}) });
  return res.ok ? res.data.items.map((i) => `${i.titleKey.replace('alerts.type.', '')}:${i.group}`).sort() : [];
}

afterAll(() => registerAccountantResolver({ legalEntityIdsOf: async () => [], accountantsOf: async () => [], reassign: async () => {} }));
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  registerAccountantResolver({
    legalEntityIdsOf: async () => [], reassign: async () => {},
    accountantsOf: async (_db, id) => (id === LE.ip3 ? [w.ctx.ipacc2.actor.userId] : [w.ctx.ipacc.actor.userId]),
  });
  await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:1', at: T0, locationId: w.loc.rest1, data: { amount: 100 } });
  await raiseAt({ type: 'hr_document_due', dedupeKey: 'hr_document_due:1:patent_pay', at: T0, locationId: null, data: { legalEntityId: LE.ip1 } });
  await raiseAt({ type: 'hr_document_due', dedupeKey: 'hr_document_due:2:patent_pay', at: T0, locationId: null, data: { legalEntityId: LE.ip3 } });
});

describe('«Задачи»: источник alerts.open — SQL-область и группа', () => {
  it('бух. по ИП видит тревоги только своего ИП и решает их (decide)', async () => {
    expect(await mine(w.ctx.ipacc)).toEqual(['hr_document_due:decide']);
    expect(await mine(w.ctx.ipacc2)).toEqual(['hr_document_due:decide']);
    expect((await listMyTasks(w.ctx.ipacc, { source: 'alerts.open' }))).toMatchObject({ ok: true, data: { total: 1 } });
  });

  it('гл. бухгалтер видит всё; кнопки у него только на тревоге с ним в resolvers, остальное — info', async () => {
    expect(await mine(w.ctx.chief)).toEqual(['cash_discrepancy:decide', 'hr_document_due:info', 'hr_document_due:info']);
    expect(await mine(w.ctx.chief, 'decide')).toEqual(['cash_discrepancy:decide']);
    expect(await countMyTasks(w.ctx.chief, { source: 'alerts.open', group: 'info' })).toBe(2);
  });

  it('менеджер точки видит только тревоги своей точки и не решает их; чужая точка — пусто', async () => {
    expect(await mine(w.ctx.rest1)).toEqual(['cash_discrepancy:info']);
    expect(await mine(w.ctx.rest2)).toEqual([]);
    expect(await countMyTasks(w.ctx.rest1, { source: 'alerts.open', group: 'decide' })).toBe(0);
  });

  it('роль вне audience (менеджер кассы, закупщик) не видит этих тревог', async () => {
    expect(await mine(w.ctx.cashman2)).toEqual([]);
    expect(await mine(w.ctx.purchaser)).toEqual([]);
  });

  it('учредитель «за точку» не уходит на /a/*: строка остаётся в «Задачах»; в сети — экран тревог', async () => {
    const acting = await buildCtx(w.ctx.admin.actor, clock.now(), w.loc.rest1);
    const inPoint = await listMyTasks(acting, { source: 'alerts.open' });
    expect(inPoint.ok && inPoint.data.items.every((i) => i.href === '/tasks?source=alerts.open')).toBe(true);
    const network = await listMyTasks(await buildCtx(w.ctx.admin.actor, clock.now(), null), { source: 'alerts.open' });
    expect(network.ok && network.data.items.every((i) => i.href === '/a/alerts')).toBe(true);
  });
});
