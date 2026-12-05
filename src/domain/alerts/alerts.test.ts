import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alertEvents } from '@/db/schema';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { fail } from '@/domain/ledger/failure';
import {
  act, type AlertType, autoClose, explain, getAlert, listAlerts, listMyExplanationRequests, listNotifications, markNotificationsRead,
  notify, raise, registerAlertType,
} from './index';

// Виды регистрируются прямо в тесте (критерий таска) — с именами, которых нет у владельцев.
const T_PLAIN = 'test_plain' as AlertType;
const T_OWNED = 'test_owned' as AlertType;
const handled: string[] = [];
registerAlertType({ type: T_PLAIN, actions: [
  { id: 'accepted', labelKey: 'alerts.action.accepted', needsComment: true },
  { id: 'surplus', labelKey: 'alerts.action.accept_surplus', availableWhen: (a) => Number(a.data.surplus ?? 0) > 0 },
  { id: 'fault', labelKey: 'alerts.action.employee_fault', needsEmployee: true },
  { id: 'ask', labelKey: 'alerts.action.ask', isAsk: true },
] });
registerAlertType({ type: T_OWNED, actions: [{ id: 'ok', labelKey: 'alerts.action.accepted' }, { id: 'boom', labelKey: 'alerts.action.duplicate' }],
  onAction: async (_tx, ctx, alert, actionId) => {
    if (actionId === 'boom') fail('CONFLICT', 'test.boom');
    handled.push(`${alert.id}:${actionId}:${ctx.actor.fullName}`);
  } });

const T_MONEY = 'test_money' as AlertType;
registerAlertType({ type: T_MONEY, actions: [{ id: 'accepted', labelKey: 'alerts.action.accepted' }],
  fields: [{ key: 'qty', labelKey: 'test.qty', format: 'qty', unitKey: 'unit' }, { key: 'amount', labelKey: 'test.amount', format: 'money' }] });

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  handled.length = 0;
});

const raiseOne = (over: Partial<Parameters<typeof raise>[1]> = {}) => withTx((tx) => raise(tx, { type: T_PLAIN, dedupeKey: randomUUID(), at: w.ctx.admin.now,
  locationId: w.loc.warehouse, responsibleUserId: w.ctx.purchaser.actor.userId, data: { surplus: 0 }, ...over }));
const kinds = async (ctx: Ctx) => {
  const r = await listNotifications(ctx, {});
  return r.ok ? r.data.items.map((n) => n.kind) : [];
};

describe('raise и autoClose', () => {
  it('повтор dedupeKey дубля не создаёт; новая тревога уведомляет админов; autoClose с причиной', async () => {
    const key = randomUUID();
    const first = await raiseOne({ dedupeKey: key });
    expect(first.created).toBe(true);
    expect(await raiseOne({ dedupeKey: key })).toEqual({ alertId: first.alertId, created: false });
    expect([await kinds(w.ctx.admin), await kinds(w.ctx.admin2), await kinds(w.ctx.purchaser)]).toEqual([['alert_new'], ['alert_new'], ['alert_new']]); // учредителям — по audience, закупщику — как ответственному (M.3.9)
    w.setNow(new Date(T0.getTime() + 90 * 60_000));
    await withTx((tx) => autoClose(tx, { dedupeKey: key, reasonKey: 'alerts.autoClosed.recounted', at: w.ctx.admin.now }));
    const view = await getAlert(w.ctx.admin, { alertId: first.alertId });
    expect(view).toMatchObject({ ok: true, data: { status: 'auto_closed', openMinutes: 90, actions: [],
      resolution: { actionId: 'auto_closed', comment: 'alerts.autoClosed.recounted' } } });
  });
});

describe('act (только админ)', () => {
  it('кнопки по availableWhen; комментарий и сотрудник по требованию; решение видно с кем и когда; события в alert_events', async () => {
    const { alertId } = await raiseOne();
    const v = await getAlert(w.ctx.admin, { alertId });
    expect(v.ok && v.data.actions.map((a) => a.id)).toEqual(['accepted', 'fault', 'ask']);
    expect(await act(w.ctx.admin, { alertId, actionId: 'surplus' })).toMatchObject({ ok: false, error: { fields: { actionId: 'alerts.actionUnavailable' } } });
    expect(await act(w.ctx.admin, { alertId, actionId: 'accepted' })).toMatchObject({ ok: false, error: { fields: { comment: 'errors.field.required' } } });
    expect(await act(w.ctx.admin, { alertId, actionId: 'fault' })).toMatchObject({ ok: false, error: { fields: { employeeUserId: 'errors.field.required' } } });
    for (const ctx of [w.ctx.purchaser, w.ctx.warehouse]) expect(await act(ctx, { alertId, actionId: 'accepted', comment: 'x' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    w.setNow(new Date(T0.getTime() + 5 * 60_000));
    const done = await act(w.ctx.admin2, { alertId, actionId: 'fault', employeeUserId: w.ctx.purchaser.actor.userId, comment: 'перевес' });
    expect(done).toMatchObject({ ok: true, data: { status: 'resolved', actions: [], resolution: { actionId: 'fault', comment: 'перевес',
      employeeName: 'Закупщик 1', by: 'Админ 2', at: new Date(T0.getTime() + 5 * 60_000).toISOString() } } });
    expect(await act(w.ctx.admin, { alertId, actionId: 'accepted', comment: 'x' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const events = await getDb().select({ kind: alertEvents.kind }).from(alertEvents);
    expect(events.map((e) => e.kind)).toEqual(['raised', 'resolved:fault']);
  });

  it('onAction владельца — в той же транзакции: отказ обработчика откатывает решение', async () => {
    const { alertId } = await raiseOne({ type: T_OWNED });
    expect(await act(w.ctx.admin, { alertId, actionId: 'boom' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'test.boom' } });
    expect(await getAlert(w.ctx.admin, { alertId })).toMatchObject({ ok: true, data: { status: 'open' } });
    expect((await act(w.ctx.admin, { alertId, actionId: 'ok' })).ok).toBe(true);
    expect(handled).toEqual([`${alertId}:ok:Админ 1`]);
  });
});

describe('«Спросить» → объяснение (история 44)', () => {
  it('ждёт объяснения и уведомляет ответственного; объясняет только он; снова open и уведомление админам', async () => {
    const { alertId } = await raiseOne();
    const older = await raiseOne({ at: new Date(T0.getTime() - 60_000) });
    expect(await act(w.ctx.admin, { alertId, actionId: 'ask', comment: 'почему дороже?' })).toMatchObject({ ok: true, data: { status: 'waiting_explanation' } });
    expect([...(await kinds(w.ctx.purchaser))].sort()).toEqual(['alert_new', 'alert_new', 'explanation_requested']); // две «новых» — как ответственному
    const mine = await listMyExplanationRequests(w.ctx.purchaser);
    expect(mine.ok && mine.data.map((a) => [a.id, a.status, a.actions.length])).toEqual([[alertId, 'waiting_explanation', 0], [older.alertId, 'open', 0]]);
    expect(await getAlert(w.ctx.purchaser, { alertId })).toMatchObject({ ok: true });
    for (const ctx of [w.ctx.purchaser2, w.ctx.admin]) {
      expect(await explain(ctx, { alertId, text: 'не я' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    expect(await getAlert(w.ctx.purchaser2, { alertId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    w.setNow(new Date(T0.getTime() + 2 * 60_000));
    expect(await explain(w.ctx.purchaser, { alertId, text: '  подорожало на рынке  ' })).toMatchObject({ ok: true,
      data: { status: 'open', explanation: { text: 'подорожало на рынке', by: 'Закупщик 1' } } });
    expect(await kinds(w.ctx.admin)).toEqual(['explanation_given', 'alert_new', 'alert_new']);
  });
});

describe('listAlerts и уведомления', () => {
  it('старые сверху, по странице с курсором, фильтры; не админу — FORBIDDEN', async () => {
    const ids: Id[] = [];
    for (let i = 0; i < 3; i += 1) ids.push((await raiseOne({ at: new Date(T0.getTime() + i * 60_000), locationId: i === 2 ? w.loc.cex : w.loc.warehouse })).alertId);
    await raiseOne({ at: new Date('2026-12-03T18:59:00Z') }); // 3 декабря 23:59 по Ташкенту
    const page1 = await listAlerts(w.ctx.admin, { limit: 2, from: '2026-12-04', to: '2026-12-04' });
    expect(page1.ok && page1.data.items.map((a) => a.id)).toEqual(ids.slice(0, 2));
    const page2 = await listAlerts(w.ctx.admin, { limit: 2, from: '2026-12-04', cursor: page1.ok ? page1.data.nextCursor : null });
    expect(page2.ok && [page2.data.items.map((a) => a.id), page2.data.nextCursor]).toEqual([[ids[2]], null]);
    const byLoc = await listAlerts(w.ctx.admin, { locationId: w.loc.cex, status: ['open'], type: [] });
    expect(byLoc.ok && byLoc.data.items.map((a) => a.location?.name)).toEqual(['Цех']);
    expect(await listAlerts(w.ctx.cex, {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('notify по людям, ролям и точке; listNotifications новые сверху со ссылкой; markNotificationsRead', async () => {
    const docId = randomUUID();
    await withTx((tx) => notify(tx, { to: { locationId: w.loc.rest1 }, kind: 'incoming', payload: { documentId: docId }, at: T0 }));
    await withTx((tx) => notify(tx, { to: { roles: ['purchaser'], userIds: [w.ctx.rest1.actor.userId] }, kind: 'task_new', payload: {}, at: new Date(T0.getTime() + 1000) }));
    const list = await listNotifications(w.ctx.rest1, { limit: 1 });
    expect(list.ok && list.data.items.map((n) => [n.kind, n.read, n.href])).toEqual([['task_new', false, null]]);
    const rest = await listNotifications(w.ctx.rest1, { cursor: list.ok ? list.data.nextCursor : null });
    expect(rest.ok && rest.data.items.map((n) => [n.kind, n.href])).toEqual([['incoming', `/doc/${docId}`]]);
    expect([await kinds(w.ctx.purchaser), await kinds(w.ctx.purchaser2), await kinds(w.ctx.rest2)]).toEqual([['task_new'], ['task_new'], []]);
    expect((await markNotificationsRead(w.ctx.rest1, { ids: 'all' })).ok).toBe(true);
    const after = await listNotifications(w.ctx.rest1, {});
    expect(after.ok && after.data.items.every((n) => n.read)).toBe(true);
    const p = await listNotifications(w.ctx.purchaser, {});
    expect(p.ok && p.data.items[0].read).toBe(false);
  });
});

describe('подписи видов, кнопок и уведомлений (§11)', () => {
  it.each(['ru', 'uz'] as const)('%s: alerts.json знает все 30 видов, их кнопки и 12 видов уведомлений', async (locale) => {
    const { loadMessages } = await import('@/i18n/messages');
    const { ALERT_ACTIONS, ALERT_TYPES, NOTIFICATION_KINDS, alertActionLabelKey, alertTypeLabelKey } = await import('./types');
    const messages = await loadMessages(locale);
    const lookup = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
    expect(ALERT_TYPES).toHaveLength(30);
    expect(NOTIFICATION_KINDS).toHaveLength(12);
    const keys = [...ALERT_TYPES.map(alertTypeLabelKey), ...ALERT_TYPES.flatMap((t) => ALERT_ACTIONS[t].map(alertActionLabelKey)),
      ...NOTIFICATION_KINDS.map((k) => `alerts.notification.kind.${k}`)];
    for (const key of keys) expect(lookup(key), key).toMatch(/\S/);
  });
});


describe('деньги в тревогах (§9) и данные вида на карточке', () => {
  it('менеджер точки — ответственный получает тревогу без денежных полей; админ и закупщик — с ними', async () => {
    const data = { qty: 3, unit: 'kg', amount: 450_000 };
    const { alertId } = await raiseOne({ type: T_MONEY, responsibleUserId: w.ctx.rest1.actor.userId, locationId: w.loc.rest1, data });
    const mine = await listMyExplanationRequests(w.ctx.rest1);
    const one = await getAlert(w.ctx.rest1, { alertId });
    for (const view of [mine.ok ? mine.data[0] : null, one.ok ? one.data : null]) {
      expect(view?.data).toEqual({ qty: 3, unit: 'kg' });
      expect(view?.details).toEqual([{ key: 'qty', labelKey: 'test.qty', format: 'qty', value: 3, unit: 'kg' }]);
    }
    expect(await getAlert(w.ctx.admin, { alertId })).toMatchObject({ ok: true, data: { data,
      details: [{ key: 'qty' }, { key: 'amount', labelKey: 'test.amount', format: 'money', value: 450_000, unit: null }] } });
    const { alertId: purchasers } = await raiseOne({ type: T_MONEY, data });
    expect(await getAlert(w.ctx.purchaser, { alertId: purchasers })).toMatchObject({ ok: true, data: { data: { amount: 450_000 } } });
  });

  it('необъявленный ключ data (денежный по смыслу) — приёмщику не уходит, админу уходит: список разрешённых, а не запретных', async () => {
    const data = { qty: 2, unit: 'kg', amount: 90_000, supplierPricePerKg: 45_000 };
    const { alertId } = await raiseOne({ type: T_MONEY, responsibleUserId: w.ctx.warehouse.actor.userId, locationId: w.loc.warehouse, data });
    const receiver = await getAlert(w.ctx.warehouse, { alertId });
    expect(receiver.ok && receiver.data.data).toEqual({ qty: 2, unit: 'kg' });
    const admin = await getAlert(w.ctx.admin, { alertId });
    expect(admin.ok && admin.data.data).toEqual(data);
  });
});
