// «Нужно к» (R25) и тревога просрочки заявки request_overdue (R28, R27.1): заявка, доска, лист сборки, фоновая проверка.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { explain, listAlerts, listMyExplanationRequests } from '@/domain/alerts';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { assignTask, listTasks, submitPurchase, takeTask } from '@/domain/purchasing';
import { getReportMeta, runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { closeRequestRemainder, createRequest, getLocationHome, getPickList, getRequest, runRequestOverdueCheck } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z'); // 5 декабря в поясе бизнеса
const DAY_AFTER = new Date('2026-12-06T12:00:00Z'); // конец 5 декабря уже прошёл в любом поясе от UTC−5 до UTC+12
type R = { ok: boolean; error?: { code: string; fields?: Record<string, string> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const request = (ctx: Ctx, productId: string, extra: { neededBy?: string | null; urgent?: boolean } = {}) =>
  createRequest(ctx, { idempotencyKey: randomUUID(), lines: [{ productId, qty: 3 }], urgent: Boolean(extra.urgent),
    urgentReason: extra.urgent ? 'банкет' : null, note: null, neededBy: extra.neededBy ?? null });
const check = (at: Date) => withTx((tx) => runRequestOverdueCheck(tx, { now: at }));
const overdueAlerts = async (ctx: Ctx) => data(await listAlerts(ctx, { type: ['request_overdue'] })).items;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('createRequest: «Нужно к»', () => {
  it('a past date is VALIDATION neededByPast; today is fine and shows in the request, on the purchaser task', async () => {
    const past = await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-04' });
    expect(past).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { neededBy: 'movement.err.neededByPast' } } });
    const created = data(await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-05' }));
    expect(data(await getRequest(w.ctx.rest1, { requestId: created.requestId })).neededBy).toBe('2026-12-05');
    expect(data(await listTasks(w.ctx.purchaser, {}))).toEqual([expect.objectContaining({ neededBy: '2026-12-05' })]);
    const none = data(await request(w.ctx.rest1, w.products.milk));
    expect(data(await getRequest(w.ctx.rest1, { requestId: none.requestId })).neededBy).toBeNull();
  });

  it('a repeat of the key by the author replays even when the date has passed since (replayed before neededByPast)', async () => {
    const input = { idempotencyKey: randomUUID(), lines: [{ productId: w.products.milk, qty: 3 }], urgent: false, urgentReason: null, note: null,
      neededBy: '2026-12-05' };
    const first = data(await createRequest(w.ctx.rest1, input));
    w.setNow(DAY_AFTER);
    expect(await createRequest(w.ctx.rest1, input)).toMatchObject({ ok: true, replayed: true, data: { requestId: first.requestId } });
  });

  it('the pick list goes urgent → nearest «Нужно к» (empty last) → older', async () => {
    const plain = data(await request(w.ctx.rest1, w.products.rice));
    const late = data(await request(w.ctx.rest2, w.products.rice, { neededBy: '2026-12-20' }));
    const soon = data(await request(w.ctx.rest1, w.products.rice, { neededBy: '2026-12-07' }));
    const urgent = data(await request(w.ctx.rest2, w.products.rice, { urgent: true }));
    const home = data(await getLocationHome(w.ctx.warehouse));
    expect(home.toPick.map((r) => r.requestId)).toEqual([urgent.requestId, soon.requestId, late.requestId, plain.requestId]);
    expect(home.toPick.find((r) => r.requestId === soon.requestId)?.neededBy).toBe('2026-12-07');
    expect(data(await getPickList(w.ctx.warehouse, { requestId: soon.requestId })).neededBy).toBe('2026-12-07');
    expect(data(await getPickList(w.ctx.warehouse, { requestId: plain.requestId })).neededBy).toBeNull();
  });

  it('the requests report has a neededBy date column; a request without the date shows empty', async () => {
    const dated = data(await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-09' }));
    const plain = data(await request(w.ctx.rest2, w.products.rice));
    const meta = data(await getReportMeta(w.ctx.admin, { reportId: 'requests' }));
    expect(meta.columns).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'neededBy', type: 'date' })]));
    const rows = data(await runReport(w.ctx.admin, { reportId: 'requests', filters: { period: { from: '2026-12-01', to: '2026-12-31' } } })).rows;
    expect(rows.find((r) => r.requestId === dated.requestId)?.neededBy).toBe('2026-12-09');
    expect(rows.find((r) => r.requestId === plain.requestId)?.neededBy).toBeNull();
  });
});

describe('request_overdue', () => {
  it('raises after the end of «Нужно к», asks the assigned purchaser at once, hides from another purchaser, closes when finished', async () => {
    const created = data(await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-05' }));
    const [task] = data(await listTasks(w.ctx.purchaser, {}));
    data(await assignTask(w.ctx.admin, { taskId: task.id, purchaserUserId: w.ctx.purchaser.actor.userId }));
    expect((await check(new Date('2026-12-05T10:00:00Z'))).raised).toBe(0);
    expect((await check(DAY_AFTER)).raised).toBe(1);
    expect((await check(DAY_AFTER)).raised).toBe(0);

    const [alert] = await overdueAlerts(w.ctx.admin);
    expect(alert).toMatchObject({ status: 'waiting_explanation', location: { id: w.loc.rest1 } });
    expect(alert.details.map((d) => d.key)).toEqual(['number', 'location', 'neededBy', 'openLines', 'assignee']);
    // «Нужно к 05.12» — дата заявки, а не конец суток в UTC («06.12 00:00» на экране).
    expect(alert.details.find((d) => d.key === 'neededBy')).toMatchObject({ format: 'date', value: '2026-12-05' });
    expect(alert.data).toMatchObject({ number: String(created.number), openLines: 1, assignee: expect.any(String) });
    const mine = data(await listMyExplanationRequests(w.ctx.purchaser));
    expect(mine.map((a) => a.id)).toEqual([alert.id]);
    expect(await overdueAlerts(w.ctx.purchaser2)).toEqual([]);
    expect(code(await explain(w.ctx.purchaser, { alertId: alert.id, text: 'нет у поставщика до пятницы' }))).toBe('OK');
    // Ответ закупщика виден в карточке заявки точки (решение 4 части C): кто и что ответил.
    expect(data(await getRequest(w.ctx.rest1, { requestId: created.requestId })).explanations)
      .toEqual([{ authorName: 'Закупщик 1', text: 'нет у поставщика до пятницы', at: T0.toISOString() }]);

    w.setNow(DAY_AFTER);
    data(await closeRequestRemainder(w.ctx.rest1, { requestId: created.requestId, reason: 'уже не нужно' }));
    await check(new Date(DAY_AFTER.getTime() + 60_000));
    expect((await overdueAlerts(w.ctx.admin))[0]).toMatchObject({ status: 'auto_closed' });
  });

  it('the pass does not grow with history: a request with a raised alert and a finished request leave the selection', async () => {
    data(await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-05' }));
    data(await request(w.ctx.rest2, w.products.milk, { neededBy: '2026-12-05' }));
    const doneTask = data(await listTasks(w.ctx.purchaser, {})).find((t) => t.toLocationId === w.loc.rest2)!;
    data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest2,
      invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-06', deliveryNote: null,
      lines: [{ productId: w.products.milk, taskIds: [doneTask.id], qty: 3, pricePerUnit: 1000 }], photos: [], clientCreatedAt: T0.toISOString() }));
    expect(await check(DAY_AFTER)).toEqual({ raised: 1, checked: 2 });
    expect(await check(new Date(DAY_AFTER.getTime() + 15 * 60_000))).toEqual({ raised: 0, checked: 1 });
    expect(await check(new Date('2026-12-20T12:00:00Z'))).toEqual({ raised: 0, checked: 0 });
  });

  it('the responsible: without an assignee — the single taker; with two assignees — nobody', async () => {
    const taken = data(await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-05' }));
    const two = data(await createRequest(w.ctx.rest2, { idempotencyKey: randomUUID(), urgent: false, urgentReason: null, note: null, neededBy: '2026-12-05',
      lines: [{ productId: w.products.milk, qty: 3 }, { productId: w.products.lambCarcass, qty: 3 }] }));
    const tasks = data(await listTasks(w.ctx.purchaser, {}));
    data(await takeTask(w.ctx.purchaser2, { taskId: tasks.find((t) => t.toLocationId === w.loc.rest1)!.id }));
    const [first, second] = tasks.filter((t) => t.toLocationId === w.loc.rest2);
    data(await assignTask(w.ctx.admin, { taskId: first.id, purchaserUserId: w.ctx.purchaser.actor.userId }));
    data(await assignTask(w.ctx.admin, { taskId: second.id, purchaserUserId: w.ctx.purchaser2.actor.userId }));
    expect((await check(DAY_AFTER)).raised).toBe(2);
    const byNumber = new Map((await overdueAlerts(w.ctx.admin)).map((a) => [a.data.number, a]));
    expect(byNumber.get(String(taken.number))).toMatchObject({ status: 'waiting_explanation' });
    expect(data(await listMyExplanationRequests(w.ctx.purchaser2)).map((a) => a.data.number)).toEqual([String(taken.number)]);
    expect(byNumber.get(String(two.number))).toMatchObject({ status: 'open', data: { assignee: '' } });
  });

  it('without a single responsible the alert stays open for the founder to ask', async () => {
    data(await request(w.ctx.rest1, w.products.milk, { neededBy: '2026-12-05' }));
    expect((await check(DAY_AFTER)).raised).toBe(1);
    expect((await overdueAlerts(w.ctx.admin))[0]).toMatchObject({ status: 'open' });
    expect(data(await listMyExplanationRequests(w.ctx.purchaser))).toEqual([]);
  });
});
