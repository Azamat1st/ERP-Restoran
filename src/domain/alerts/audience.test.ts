import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alertEvents } from '@/db/schema';
import { registerAccountantResolver } from '@/domain/identity';
import { clock } from '@/domain/platform/clock';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { act, getAlert, listAlerts, listNotifications, raise, registerAlertType } from './index';
import type { AlertType } from './types';
import { escalateAlerts } from './handover';
import { alertTypeDef } from './registry';

// Виды второго круга регистрируют владельцы в своих таксах; здесь — минимальная регистрация, чтобы проверить каркас audience / resolvers.
const registerOnce = (def: Parameters<typeof registerAlertType>[0]) => { if (!alertTypeDef(def.type)) registerAlertType(def); };
registerOnce({ type: 'cash_discrepancy', actions: [{ id: 'write_off', labelKey: 'alerts.action.write_off' }, { id: 'deduct', labelKey: 'alerts.action.deduct' }],
  fields: [{ key: 'diff', labelKey: 'test.diff', format: 'money', moneyKind: 'finance' }, { key: 'goodsCost', labelKey: 'test.goods', format: 'money' }] });
registerOnce({ type: 'hr_document_due', actions: [{ id: 'done', labelKey: 'alerts.action.done' }] });
registerOnce({ type: 'statement_missing', actions: [] });

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const HOUR = 3_600_000;
const kinds = async (ctx: Ctx) => { const r = await listNotifications(ctx, {}); return r.ok ? r.data.items.map((n) => n.kind) : []; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const raiseAt = (over: Parameters<typeof raise>[1]) => withTx((tx) => raise(tx, over));

afterAll(() => registerAccountantResolver({ legalEntityIdsOf: async () => [], accountantsOf: async () => [], reassign: async () => {} }));
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  registerAccountantResolver({
    legalEntityIdsOf: async () => [], reassign: async () => {},
    accountantsOf: async (_db, id) => (id === MONEY_WORLD_LEGAL_ENTITY_IDS.ip3 ? [w.ctx.ipacc2.actor.userId] : [w.ctx.ipacc.actor.userId]),
  });
});

describe('audience и resolvers (M.3.9)', () => {
  it('cash_discrepancy приходит управляющему этой точки, гл. бухгалтеру и учредителям; чужая точка, менеджер кассы и закупщик — нет', async () => {
    await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:1', at: T0, locationId: w.loc.rest1, data: { diff: 30_000 } });
    for (const ctx of [w.ctx.rest1, w.ctx.chief, w.ctx.admin, w.ctx.admin2]) expect(await kinds(ctx), ctx.actor.fullName).toEqual(['alert_new']);
    for (const ctx of [w.ctx.rest2, w.ctx.cashman, w.ctx.purchaser, w.ctx.ipacc]) expect(await kinds(ctx), ctx.actor.fullName).toEqual([]);
  });

  it('hr_document_due по ИП приходит бухгалтеру именно этого ИП и гл. бухгалтеру', async () => {
    await raiseAt({ type: 'hr_document_due', dedupeKey: 'hr_document_due:1', at: T0, data: { legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip3 } });
    expect(await kinds(w.ctx.ipacc2)).toEqual(['alert_new']);
    expect(await kinds(w.ctx.chief)).toEqual(['alert_new']);
    expect(await kinds(w.ctx.ipacc)).toEqual([]);
  });

  it('кнопки: решает гл. бухгалтер из resolvers и учредитель; управляющий и менеджер кассы видят, но не решают — FORBIDDEN', async () => {
    const a = await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:2', at: T0, locationId: w.loc.rest1, data: { diff: 30_000 } });
    const seen = await getAlert(w.ctx.rest1, { alertId: a.alertId });
    expect(seen.ok && seen.data.actions).toEqual([]);
    expect(code(await act(w.ctx.rest1, { alertId: a.alertId, actionId: 'write_off' }))).toBe('FORBIDDEN');
    expect(code(await act(w.ctx.cashman, { alertId: a.alertId, actionId: 'write_off' }))).toBe('FORBIDDEN');
    const chiefView = await getAlert(w.ctx.chief, { alertId: a.alertId });
    expect(chiefView.ok && chiefView.data.actions.map((x) => x.id)).toEqual(['write_off', 'deduct']);
    expect(code(await act(w.ctx.chief, { alertId: a.alertId, actionId: 'write_off' }))).toBe('OK');
    const b = await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:3', at: T0, locationId: w.loc.rest1, data: { diff: 1 } });
    expect(code(await act(w.ctx.admin, { alertId: b.alertId, actionId: 'deduct' }))).toBe('OK');
  });

  it('бух. по ИП решает только тревоги своего ИП', async () => {
    const mine = await raiseAt({ type: 'hr_document_due', dedupeKey: 'hr_document_due:2', at: T0, data: { legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 } });
    expect(code(await act(w.ctx.ipacc2, { alertId: mine.alertId, actionId: 'done' }))).toBe('FORBIDDEN');
    expect(code(await getAlert(w.ctx.ipacc2, { alertId: mine.alertId }))).toBe('FORBIDDEN');
    expect(code(await act(w.ctx.ipacc, { alertId: mine.alertId, actionId: 'done' }))).toBe('OK');
  });

  it('список: роль видит только виды из audience в своей области; роль без таких видов — FORBIDDEN', async () => {
    await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:4', at: T0, locationId: w.loc.rest1, data: {} });
    await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:5', at: T0, locationId: w.loc.rest2, data: {} });
    await raiseAt({ type: 'hr_document_due', dedupeKey: 'hr_document_due:3', at: T0, data: { legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 } });
    const count = async (ctx: Ctx) => { const r = await listAlerts(ctx, {}); return r.ok ? r.data.items.length : r.error.code; };
    expect(await count(w.ctx.admin)).toBe(3);
    expect(await count(w.ctx.chief)).toBe(3);
    expect(await count(w.ctx.rest1)).toBe(1);
    expect(await count(w.ctx.ipacc)).toBe(1);
    expect(await count(w.ctx.ipacc2)).toBe(0);
    expect(await count(w.ctx.cex)).toBe('FORBIDDEN');
  });

  it('денежное поле moneyKind finance видят все, кому видна тревога; товарные деньги — только роли с ценами', async () => {
    // вид test_only_alert, который никто не регистрирует: временное объявление с финансовым и товарным полем
    const testOnly = 'test_only_alert' as AlertType; // вне списка видов: чужому будущему виду имя не мешает
    if (!alertTypeDef(testOnly)) registerAlertType({ type: testOnly, actions: [], audience: ['point_manager', 'chief_accountant', 'admin'],
      fields: [{ key: 'diff', labelKey: 'test.diff', format: 'money', moneyKind: 'finance' }, { key: 'goodsCost', labelKey: 'test.goods', format: 'money' }] });
    const a = await raiseAt({ type: testOnly, dedupeKey: 'test_only_alert:6', at: T0, locationId: w.loc.rest1, data: { diff: 30_000, goodsCost: 5 } });
    const asManager = await getAlert(w.ctx.rest1, { alertId: a.alertId });
    expect(asManager.ok && asManager.data.data).toEqual({ diff: 30_000 });
    expect(asManager.ok && asManager.data.details.map((d) => d.key)).toEqual(['diff']);
    const asChief = await getAlert(w.ctx.chief, { alertId: a.alertId });
    expect(asChief.ok && asChief.data.data).toEqual({ diff: 30_000, goodsCost: 5 });
  });
});

describe('эскалация учредителям (M-95)', () => {
  it('тревога без учредителей в audience через alertEscalationHours (48) уходит им один раз; с учредителями в audience не эскалируется', async () => {
    const quiet = await raiseAt({ type: 'statement_missing', dedupeKey: 'statement_missing:1', at: T0, data: {} });
    await raiseAt({ type: 'cash_discrepancy', dedupeKey: 'cash_discrepancy:7', at: T0, locationId: w.loc.rest1, data: {} });
    const run = (hours: number) => withTx((tx) => escalateAlerts(tx, { now: new Date(T0.getTime() + hours * HOUR) }));
    expect(await run(47)).toBe(0);
    expect(await kinds(w.ctx.admin)).toEqual(['alert_new']); // только cash_discrepancy по audience
    expect(await run(49)).toBe(1);
    expect(await run(50)).toBe(0); // повтор безопасен
    expect((await kinds(w.ctx.admin)).sort()).toEqual(['alert_escalated', 'alert_new']);
    const events = await getDb().select().from(alertEvents).where(eq(alertEvents.alertId, quiet.alertId));
    expect(events.filter((e) => e.kind === 'escalated')).toHaveLength(1);
    clock.set(new Date(T0.getTime() + 50 * HOUR));
    const view = await getAlert(w.ctx.admin, { alertId: quiet.alertId });
    expect(view.ok && view.data.escalatedAt).not.toBeNull();
  });

  it('закрытая тревога не эскалируется', async () => {
    const quiet = await raiseAt({ type: 'statement_missing', dedupeKey: 'statement_missing:2', at: T0, data: {} });
    const { autoClose } = await import('./index');
    await withTx((tx) => autoClose(tx, { dedupeKey: 'statement_missing:2', reasonKey: 'alerts.autoClosed.recounted', at: T0 }));
    expect(await withTx((tx) => escalateAlerts(tx, { now: new Date(T0.getTime() + 60 * HOUR) }))).toBe(0);
    expect(quiet.created).toBe(true);
  });
});
