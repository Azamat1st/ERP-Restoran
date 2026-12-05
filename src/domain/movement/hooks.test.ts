// Связки movement ↔ purchasing: отмена и закрытие заявки снимают открытые задачи закупщика; закупка по задаче заявки — уведомление автору.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { entityEvents } from '@/db/schema';
import { listNotifications } from '@/domain/alerts';
import type { Ctx, Id } from '@/domain/platform/types';
import { correctPurchase, listTasks, submitPurchase, type PurchaseInput } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { cancelRequest, closeRequestRemainder, createRequest, type RequestLineInput } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const request = (ctx: Ctx, lines: RequestLineInput[]) =>
  createRequest(ctx, { idempotencyKey: randomUUID(), lines, urgent: false, urgentReason: null, note: null });
const tasksOf = async (number: number, status?: ('open' | 'in_progress' | 'done' | 'cancelled')[]) =>
  data(await listTasks(w.ctx.purchaser, status ? { status } : {})).filter((t) => t.requestNumber === number);

/** «Купил сам»: молоко по 10 ₽ за литр, итог по чеку сходится. */
async function buyMilk(qty: number, taskIds: Id[]): Promise<PurchaseInput> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  return { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false,
    receiptTotal: qty * 1000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.milk, qty, pricePerUnit: 1000, taskIds }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() };
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('request end → purchaser tasks', () => {
  it('cancelRequest cancels the open purchaser tasks of the request and records the task event', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.milk, qty: 10 }, { productId: w.products.rice, qty: 5 }]));
    const [task] = await tasksOf(r.number);
    expect(task).toBeDefined();
    expect(code(await cancelRequest(w.ctx.rest1, { requestId: r.requestId, reason: 'уже не нужно' }))).toBe('OK');
    expect(await tasksOf(r.number)).toHaveLength(0);
    expect((await tasksOf(r.number, ['cancelled'])).map((t) => t.id)).toEqual([task.id]);
    const events = await getDb().select().from(entityEvents).where(and(eq(entityEvents.entityId, task.id), eq(entityEvents.kind, 'cancelled')));
    expect(events).toHaveLength(1);
    expect(events[0].toStatus).toBe('cancelled');
  });
});

describe('request end → purchaser tasks (close)', () => {
  it('closeRequestRemainder cancels the still-open task and leaves the bought one done', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.milk, qty: 10 }, { productId: w.products.lambCarcass, qty: 2 }]));
    const tasks = await tasksOf(r.number);
    const milk = tasks.find((t) => t.productId === w.products.milk)!;
    const lamb = tasks.find((t) => t.productId === w.products.lambCarcass)!;
    data(await submitPurchase(w.ctx.purchaser, await buyMilk(10, [milk.id])));
    expect(code(await closeRequestRemainder(w.ctx.rest1, { requestId: r.requestId, reason: 'баранину не ждём' }))).toBe('OK');
    expect((await tasksOf(r.number, ['done'])).map((t) => t.id)).toEqual([milk.id]);
    expect((await tasksOf(r.number, ['cancelled'])).map((t) => t.id)).toEqual([lamb.id]);
    expect(await tasksOf(r.number)).toHaveLength(0);
  });
});

describe('request_progress «куплено»', () => {
  const progress = async () => data(await listNotifications(w.ctx.rest1, {})).items.filter((n) => n.kind === 'request_progress');

  it('a purchase on a request task notifies the request author once — replay and an unchanged correction do not repeat it', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.milk, qty: 10 }]));
    const [task] = await tasksOf(r.number);
    const input = await buyMilk(10, [task.id]);
    const doc = data(await submitPurchase(w.ctx.purchaser, input));
    const sent = await progress();
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ requestId: r.requestId, number: r.number, documentId: doc.documentId, progress: 'purchased' });
    const again = await submitPurchase(w.ctx.purchaser, input);
    expect(again.ok && again.replayed).toBe(true);
    expect(code(await correctPurchase(w.ctx.purchaser, { documentId: doc.documentId, purchase: input, reason: null }))).toBe('OK');
    expect(await progress()).toHaveLength(1);
  });

  it('a purchase without request tasks notifies nobody at the point', async () => {
    data(await submitPurchase(w.ctx.purchaser, await buyMilk(5, [])));
    expect(await progress()).toHaveLength(0);
  });
});
