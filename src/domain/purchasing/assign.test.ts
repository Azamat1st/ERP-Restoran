// Таск 10: назначение закупщика (R24), «осталось купить» одной формулой (R29) и «Не докупать» (R30).
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { entityEvents, notifications, purchaseTasks } from '@/db/schema';
import { buildCtx } from '@/domain/identity';
import { createRequest } from '@/domain/movement';
import { requestStatuses } from '@/domain/movement/requests';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { countMyTasks, getBadges, listMyTasks } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import {
  assignRequestTasks, assignTask, closeTaskRemainder, getPurchaseBootstrap, getPurchaserHome, listTasksForAssign, submitPurchase, takeTask, taskLeftQty,
} from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error!.code}:${r.error!.messageKey ?? ''}`);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const me = (key: keyof World['ctx']) => w.ctx[key].actor.userId;
const taskRow = async (id: Id) => (await getDb().select().from(purchaseTasks).where(eq(purchaseTasks.id, id)))[0];
const noticesOf = async (userId: Id) => getDb().select().from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.kind, 'task_new')));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** Заявка ресторана: молоко без точки снабжения уходит закупщику — две строки, две задачи «куда» = rest1. */
async function requestWithTasks(lines = [10, 6], neededBy: string | null = null) {
  const created = data(await createRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), urgent: false, urgentReason: null, note: null, neededBy,
    lines: lines.map((qty) => ({ productId: w.products.milk, qty })) }));
  const tasks = await getDb().select().from(purchaseTasks).orderBy(purchaseTasks.createdAt, purchaseTasks.qty);
  return { requestId: created.requestId, taskIds: tasks.map((t) => t.id) };
}

async function buy(ctx: Ctx, taskId: Id, qty: number) {
  const photo = await fakePhoto(ctx, { purpose: 'receipt' });
  return data(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: false, receiptTotal: qty * 10000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.milk, qty, pricePerUnit: 10000, taskIds: [taskId] }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: T0.toISOString() }));
}

describe('taskLeftQty', () => {
  it('заказано − куплено + недостача − «не докупать»: 100 − 60 + 2 − 0 = 42; не меньше нуля', () => {
    expect(taskLeftQty({ qty: 100, purchasedQty: 60, shortQty: 2, waivedQty: 0 })).toBe(42);
    expect(taskLeftQty({ qty: 10, purchasedQty: 4, shortQty: 0, waivedQty: 6 })).toBe(0);
    expect(taskLeftQty({ qty: 10, purchasedQty: 12 })).toBe(0);
  });
});

describe('assignTask', () => {
  it('учредитель назначает: колонка, событие assigned, уведомление назначенному; повтор — без изменений', async () => {
    const { taskIds: [task] } = await requestWithTasks([10]);
    expect(data(await assignTask(w.ctx.admin, { taskId: task, purchaserUserId: me('purchaser') }))).toEqual({ changed: true });
    expect((await taskRow(task)).assignedTo).toBe(me('purchaser'));
    const [ev] = await getDb().select().from(entityEvents).where(and(eq(entityEvents.entityId, task), eq(entityEvents.kind, 'assigned')));
    expect(ev.data).toEqual({ from: null, to: me('purchaser') });
    expect((await noticesOf(me('purchaser'))).filter((n) => (n.payload as { taskId?: string }).taskId === task)).toHaveLength(2); // создание всем + назначение
    expect((await noticesOf(me('purchaser2'))).length).toBe(1); // только «создана»
    expect(data(await assignTask(w.ctx.admin, { taskId: task, purchaserUserId: me('purchaser') }))).toEqual({ changed: false });
  });

  it('закупщик и гл. бухгалтер — FORBIDDEN; не закупщик — VALIDATION notPurchaser; закрытая задача — CONFLICT', async () => {
    const { taskIds: [task] } = await requestWithTasks([10]);
    for (const key of ['purchaser', 'chief', 'rest1'] as const) {
      expect(code(await assignTask(w.ctx[key], { taskId: task, purchaserUserId: me('purchaser') }))).toBe('FORBIDDEN:errors.forbidden');
    }
    const bad = await assignTask(w.ctx.admin, { taskId: task, purchaserUserId: me('rest1') });
    expect(bad.ok ? null : bad.error.fields).toEqual({ purchaserUserId: 'purchasing.err.notPurchaser' });
    await buy(w.ctx.purchaser, task, 10);
    expect(code(await assignTask(w.ctx.admin, { taskId: task, purchaserUserId: me('purchaser') }))).toBe('CONFLICT:purchasing.task.closed');
  });

  it('переназначение и снятие назначения освобождают задачу, взятую не новым назначенным; чужой назначенной takeTask — CONFLICT', async () => {
    const { taskIds: [a, b] } = await requestWithTasks();
    data(await takeTask(w.ctx.purchaser, { taskId: a }));
    data(await assignTask(w.ctx.admin, { taskId: a, purchaserUserId: me('purchaser2') }));
    expect(await taskRow(a)).toMatchObject({ status: 'open', takenBy: null, assignedTo: me('purchaser2') });
    expect(code(await takeTask(w.ctx.purchaser, { taskId: a }))).toBe('CONFLICT:purchasing.task.assignedToOther');
    data(await takeTask(w.ctx.purchaser2, { taskId: a }));
    data(await takeTask(w.ctx.purchaser, { taskId: b }));
    data(await assignTask(w.ctx.admin, { taskId: a, purchaserUserId: null }));
    expect(await taskRow(a)).toMatchObject({ status: 'open', takenBy: null, assignedTo: null }); // решение 1: «взял» не новый назначенный
    data(await assignTask(w.ctx.admin, { taskId: b, purchaserUserId: me('purchaser') }));
    expect(await taskRow(b)).toMatchObject({ status: 'in_progress', takenBy: me('purchaser'), assignedTo: me('purchaser') });
  });
});

describe('assignRequestTasks', () => {
  it('все открытые задачи заявки — одно уведомление; нет открытых — CONFLICT noneOpen; закупщик — FORBIDDEN', async () => {
    const { requestId, taskIds } = await requestWithTasks();
    expect(code(await assignRequestTasks(w.ctx.purchaser, { requestId, purchaserUserId: me('purchaser2') }))).toBe('FORBIDDEN:errors.forbidden');
    expect(data(await assignRequestTasks(w.ctx.admin, { requestId, purchaserUserId: me('purchaser2') }))).toEqual({ count: 2 });
    for (const id of taskIds) expect((await taskRow(id)).assignedTo).toBe(me('purchaser2'));
    expect((await noticesOf(me('purchaser2'))).filter((n) => (n.payload as { requestId?: string }).requestId === requestId)).toHaveLength(1);
    for (const id of taskIds) await buy(w.ctx.purchaser2, id, Number((await taskRow(id)).qty));
    expect(code(await assignRequestTasks(w.ctx.admin, { requestId, purchaserUserId: me('purchaser') }))).toBe('CONFLICT:purchasing.task.noneOpen');
  });
});

describe('closeTaskRemainder («Не докупать»)', () => {
  it('куплено 4 из 10 → остаток 6 закрыт, событие, строка заявки «закрыта», заявка closed, doneQty 4; повтор — CONFLICT closed', async () => {
    const { requestId, taskIds: [task] } = await requestWithTasks([10]);
    expect(code(await closeTaskRemainder(w.ctx.purchaser, { taskId: task, reason: 'хватит' }))).toBe('CONFLICT:purchasing.task.nothingBought');
    await buy(w.ctx.purchaser, task, 4);
    expect(code(await closeTaskRemainder(w.ctx.rest1, { taskId: task, reason: 'хватит' }))).toBe('FORBIDDEN:errors.forbidden');
    expect(code(await closeTaskRemainder(w.ctx.purchaser, { taskId: task, reason: '' }))).toBe('VALIDATION:errors.validation');
    expect(data(await closeTaskRemainder(w.ctx.purchaser, { taskId: task, reason: 'хватит' }))).toEqual({ waived: 6 });
    expect(await taskRow(task)).toMatchObject({ status: 'done', waivedQty: 6 });
    const [ev] = await getDb().select().from(entityEvents).where(and(eq(entityEvents.entityId, task), eq(entityEvents.kind, 'remainder_closed')));
    expect(ev).toMatchObject({ reason: 'хватит', data: { qty: 6, reason: 'хватит' } });
    const snap = (await withTx((tx) => requestStatuses(tx, [requestId]))).get(requestId)!;
    expect(snap.status).toBe('closed');
    expect(Object.values(snap.lines)).toEqual([{ state: 'closed', doneQty: 4 }]);
    expect(code(await closeTaskRemainder(w.ctx.purchaser, { taskId: task, reason: 'хватит' }))).toBe('CONFLICT:purchasing.task.closed');
  });

  it('назначена другому — CONFLICT assignedToOther; взята другим — CONFLICT takenByOther', async () => {
    const { taskIds: [a, b] } = await requestWithTasks();
    await buy(w.ctx.purchaser, a, 2);
    await buy(w.ctx.purchaser, b, 2);
    data(await assignTask(w.ctx.admin, { taskId: a, purchaserUserId: me('purchaser2') }));
    expect(code(await closeTaskRemainder(w.ctx.purchaser, { taskId: a, reason: 'хватит' }))).toBe('CONFLICT:purchasing.task.assignedToOther');
    data(await takeTask(w.ctx.purchaser2, { taskId: b }));
    expect(code(await closeTaskRemainder(w.ctx.purchaser, { taskId: b, reason: 'хватит' }))).toBe('CONFLICT:purchasing.task.takenByOther');
  });
});

describe('одно условие «мои задачи» (purchaserTaskSql)', () => {
  it('назначенная одному не видна другому в источниках, на доске — блоком; count = list у всех ролей мира; значок совпадает', async () => {
    const { taskIds: [a, b] } = await requestWithTasks();
    data(await assignTask(w.ctx.admin, { taskId: a, purchaserUserId: me('purchaser') }));
    const sources = ['request', 'shortage', 'min_stock'];
    for (const key of Object.keys(w.ctx) as (keyof World['ctx'])[]) {
      const ctx = await buildCtx(w.ctx[key].actor, T0, null);
      for (const source of sources) {
        const rows = await listMyTasks(ctx, { source });
        expect(rows.ok && rows.data.items.length, `${key}:${source}`).toBe(await countMyTasks(ctx, { source }));
      }
    }
    const tasksOf = async (key: 'purchaser' | 'purchaser2') => {
      const ctx = await buildCtx(w.ctx[key].actor, T0, null);
      const items = data(await listMyTasks(ctx, { source: 'request' })).items.map((i) => i.id).sort();
      return { items, badge: data(await getBadges(ctx)).tasks };
    };
    expect(await tasksOf('purchaser')).toEqual({ items: [`task:${a}`, `task:${b}`].sort(), badge: 2 });
    expect(await tasksOf('purchaser2')).toEqual({ items: [`task:${b}`], badge: 1 });
    const home = data(await getPurchaserHome(w.ctx.purchaser2));
    expect(home.tasks.find((t) => t.id === a)?.assignedTo?.userId).toBe(me('purchaser'));
    expect(data(await getPurchaserHome(w.ctx.purchaser)).tasks[0].id).toBe(a); // назначенная мне — первой
    // Плитка «Задачи» на /p — то же условие, что значок.
    expect(home.myTaskCount).toBe(1);
    expect(data(await getPurchaserHome(w.ctx.purchaser)).myTaskCount).toBe(2);
  });

  it('офлайн-справочник purchaser2 приходит без задачи, назначенной purchaser; закупка по задаче, назначенной другому после выбора, — ok', async () => {
    const { taskIds: [a, b] } = await requestWithTasks();
    data(await assignTask(w.ctx.admin, { taskId: a, purchaserUserId: me('purchaser') }));
    expect(data(await getPurchaseBootstrap(w.ctx.purchaser2)).openTasks.map((t) => t.id)).toEqual([b]);
    expect(data(await getPurchaseBootstrap(w.ctx.purchaser)).openTasks.map((t) => t.id).sort()).toEqual([a, b].sort());
    // purchaser2 выбрал свободную b без сети; учредитель назначил её purchaser — закупка из очереди не отклоняется (R24).
    data(await assignTask(w.ctx.admin, { taskId: b, purchaserUserId: me('purchaser') }));
    expect((await buy(w.ctx.purchaser2, b, 2)).documentId).toEqual(expect.any(String));
  });
});

describe('listTasksForAssign', () => {
  it('учредитель и гл. бухгалтер — группы по заявкам и список закупщиков; закупщик — FORBIDDEN', async () => {
    const { requestId } = await requestWithTasks([10, 6], '2026-12-12');
    const view = data(await listTasksForAssign(w.ctx.chief));
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0].request).toMatchObject({ id: requestId, neededBy: '2026-12-12' });
    expect(view.groups[0].tasks.map((t) => t.leftQty).sort()).toEqual([10, 6].sort());
    expect(view.purchasers.map((p) => p.userId).sort()).toEqual([me('purchaser'), me('purchaser2')].sort());
    expect(code(await listTasksForAssign(w.ctx.purchaser))).toBe('FORBIDDEN:errors.forbidden');
  });
});
