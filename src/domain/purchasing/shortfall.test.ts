// Таск 12: недостача приёмки возвращается в «осталось купить» (R29, решение 2 части C) — через публичные confirmReceipt / recount / submitInvoice.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { entityEvents, notifications, purchaseTasks } from '@/db/schema';
import { createRequest } from '@/domain/movement';
import { requestStatuses } from '@/domain/movement/requests';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { confirmReceipt, getBlindSheet, recount, submitInvoice } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { submitPurchase, taskLeftQty } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const taskRow = async (id: Id) => (await getDb().select().from(purchaseTasks).where(eq(purchaseTasks.id, id)))[0];
const leftOf = async (id: Id) => taskLeftQty(await taskRow(id));
const shortEvents = async (id: Id) => getDb().select().from(entityEvents).where(and(eq(entityEvents.entityId, id), eq(entityEvents.kind, 'receipt_shortfall')));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** Заявка ресторана на молоко (поставщика-точки нет) → одна задача закупщику «куда» = rest1. */
async function requestTask(qty: number) {
  const created = data(await createRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), urgent: false, urgentReason: null, note: null, neededBy: null,
    lines: [{ productId: w.products.milk, qty }] }));
  const [task] = await getDb().select().from(purchaseTasks);
  return { requestId: created.requestId, taskId: task.id };
}

async function buy(taskId: Id, qty: number, kind: 'self' | 'supplier_order' = 'self') {
  const ctx = w.ctx.purchaser;
  const photos = kind === 'self' ? [{ fileId: await fakePhoto(ctx, { purpose: 'receipt' }), role: 'receipt' as const }] : [];
  return data(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind, supplierId: kind === 'self' ? w.suppliers.marketSeller : w.suppliers.dairy,
    toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: kind === 'self' ? qty * 10000 : null, totalMismatchReason: null,
    deliveryDate: kind === 'self' ? null : '2026-12-05', deliveryNote: null, lines: [{ productId: w.products.milk, qty, pricePerUnit: 10000, taskIds: [taskId] }],
    photos, clientCreatedAt: T0.toISOString() })).documentId;
}

async function receive(ctx: Ctx, documentId: Id, qty: number) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  return data(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: ctx.now.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })) }));
}

describe('syncReceiptShortfall — через приёмку', () => {
  it('запросили 100, купили 60, приняли 58 → осталось купить 42; в заявке принято 58', async () => {
    const { requestId, taskId } = await requestTask(100);
    const doc = await buy(taskId, 60);
    expect(await leftOf(taskId)).toBe(40);
    await receive(w.ctx.rest1, doc, 58);
    expect(await taskRow(taskId)).toMatchObject({ shortQty: 2, purchasedQty: 60 });
    expect(await leftOf(taskId)).toBe(42);
    const snap = (await withTx((tx) => requestStatuses(tx, [requestId]))).get(requestId)!;
    expect(Object.values(snap.lines)).toEqual([{ state: expect.any(String), doneQty: 58 }]);
  });

  it('задача, закрытая покупкой, снова открыта, закупщики получают «Новая задача»; пересчёт с тем же числом не задваивает', async () => {
    const { taskId } = await requestTask(10);
    const doc = await buy(taskId, 10);
    expect((await taskRow(taskId)).status).toBe('done');
    const r = await receive(w.ctx.rest1, doc, 8);
    expect(await taskRow(taskId)).toMatchObject({ status: 'open', takenBy: null, shortQty: 2 });
    const [reopened] = await getDb().select().from(entityEvents).where(and(eq(entityEvents.entityId, taskId), eq(entityEvents.kind, 'reopened')));
    expect(reopened).toMatchObject({ reason: 'receipt_shortfall', fromStatus: 'done', toStatus: 'open' });
    const notes = await getDb().select().from(notifications).where(and(eq(notifications.userId, w.ctx.purchaser2.actor.userId), eq(notifications.kind, 'task_new')));
    expect(notes.length).toBeGreaterThanOrEqual(2);
    data(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [{ productId: w.products.milk, qty: 8 }] }));
    expect((await taskRow(taskId)).shortQty).toBe(2);
    expect(await shortEvents(taskId)).toHaveLength(1);
    expect(await leftOf(taskId)).toBe(2);
  });

  it('пересчёт вернул всё → недостача снята, задача снова done', async () => {
    const { taskId } = await requestTask(10);
    const doc = await buy(taskId, 10);
    const r = await receive(w.ctx.rest1, doc, 8);
    data(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [{ productId: w.products.milk, qty: 10 }] }));
    expect(await taskRow(taskId)).toMatchObject({ status: 'done', shortQty: 0 });
    expect((await shortEvents(taskId)).map((e) => (e.data as { delta: number }).delta)).toEqual([2, -2]);
  });

  it('заказ поставщику: недостача считается на шаге накладной, до неё ничего не записано', async () => {
    const { taskId } = await requestTask(20);
    const doc = await buy(taskId, 20, 'supplier_order');
    const r = await receive(w.ctx.rest1, doc, 18);
    expect((await taskRow(taskId)).shortQty).toBe(0);
    const photo = await fakePhoto(w.ctx.rest1, { purpose: 'invoice' });
    data(await submitInvoice(w.ctx.rest1, { receiptId: r.receiptId, invoiceNumber: 'Н-1', photoIds: [photo], invoiceTotal: null,
      lines: [{ productId: w.products.milk, incomingLineId: null, invoiceQty: 20, invoicePrice: 10000 }] }));
    expect(await taskRow(taskId)).toMatchObject({ shortQty: 2, status: 'open' });
  });
});
