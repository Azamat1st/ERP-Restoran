import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, documents, notifications, purchaseTasks, requestLines, requests, suggestions } from '@/db/schema';
import { clock } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { getBadges } from './index';

let w: World;
const ZERO = { notifications: 0, openAlerts: 0, tasks: 0, explanations: 0, awaitingReceipt: 0, toPick: 0, newSuggestions: 0 };
const badges = async (ctx: World['ctx'][keyof World['ctx']]) => {
  const r = await getBadges(ctx);
  if (!r.ok) throw new Error(r.error.code);
  return r.data;
};

/** Фикстуры: команд тревог, задач, заявок и отгрузок ещё нет — строки кладутся прямо в базу. */
async function seed() {
  const db = getDb();
  const now = clock.now();
  const purchaserId = w.ctx.purchaser.actor.userId;
  await db.insert(alerts).values([
    { type: 'price_growth', status: 'open', dedupeKey: 'a1', data: {}, createdAt: now },
    { type: 'price_growth', status: 'waiting_explanation', dedupeKey: 'a2', data: {}, createdAt: now, responsibleUserId: purchaserId },
    { type: 'price_growth', status: 'resolved', dedupeKey: 'a3', data: {}, createdAt: now },
  ]);
  await db.insert(suggestions).values([
    { authorUserId: w.ctx.rest1.actor.userId, recordedByUserId: w.ctx.rest1.actor.userId, text: 'т', screen: '/l', role: 'point_manager',
      locationId: w.loc.rest1, status: 'new', createdAt: now, clientCreatedAt: now, idempotencyKey: 's1' },
    { authorUserId: w.ctx.rest1.actor.userId, recordedByUserId: w.ctx.rest1.actor.userId, text: 'т', screen: '/l', role: 'point_manager',
      locationId: w.loc.rest1, status: 'accepted', createdAt: now, clientCreatedAt: now, idempotencyKey: 's2' },
  ]);
  await db.insert(notifications).values([
    { userId: w.ctx.admin.actor.userId, kind: 'alert_new', payload: {}, createdAt: now },
    { userId: w.ctx.admin.actor.userId, kind: 'alert_new', payload: {}, createdAt: now, readAt: now },
    { userId: w.ctx.warehouse.actor.userId, kind: 'incoming', payload: {}, createdAt: now },
  ]);
  await db.insert(purchaseTasks).values([
    { productId: w.products.milk, qty: 5, toLocationId: w.loc.warehouse, origin: 'min_stock', status: 'open', createdAt: now },
    { productId: w.products.rice, qty: 5, toLocationId: w.loc.warehouse, origin: 'min_stock', status: 'done', createdAt: now },
  ]);
  await db.insert(documents).values({ type: 'transfer', kind: 'without_request', number: 1, status: 'in_transit', locationId: w.loc.cex,
    fromLocationId: w.loc.cex, toLocationId: w.loc.warehouse, authorUserId: w.ctx.cex.actor.userId, sessionId: w.ctx.cex.actor.sessionId,
    idempotencyKey: 'd1', createdAt: now });
  const [request] = await db.insert(requests).values({ number: 1, locationId: w.loc.rest1, authorUserId: w.ctx.rest1.actor.userId,
    status: 'submitted', createdAt: now, idempotencyKey: 'r1' }).returning();
  await db.insert(requestLines).values({ requestId: request.id, productId: w.products.rice, qty: 10, sourceLocationId: w.loc.warehouse });
}

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});

describe('getBadges — счётчик колокольчика по ролям (история 60)', () => {
  it('пустая система — нули у всех', async () => {
    expect(await badges(w.ctx.admin)).toEqual(ZERO);
    expect(await badges(w.ctx.rest1)).toEqual(ZERO);
  });

  it('админ — открытые тревоги, новые предложения, свои непрочитанные уведомления', async () => {
    await seed();
    expect(await badges(w.ctx.admin)).toEqual({ ...ZERO, openAlerts: 2, newSuggestions: 1, notifications: 1 });
  });

  it('закупщик — задачи и просьбы объяснить', async () => {
    await seed();
    expect(await badges(w.ctx.purchaser)).toEqual({ ...ZERO, tasks: 1, explanations: 1 });
  });

  it('точка — «ждут приёмки» и «на сборку»; чужие точки не считаются', async () => {
    await seed();
    expect(await badges(w.ctx.warehouse)).toEqual({ ...ZERO, awaitingReceipt: 1, toPick: 1, notifications: 1 });
    expect(await badges(w.ctx.cex)).toEqual(ZERO);
  });

  it('«ждут приёмки» — и «заказано», и «в пути» (история 22)', async () => {
    await seed();
    await getDb().insert(documents).values({ type: 'transfer', kind: 'without_request', number: 2, status: 'ordered', locationId: w.loc.cex,
      fromLocationId: w.loc.cex, toLocationId: w.loc.warehouse, authorUserId: w.ctx.cex.actor.userId, sessionId: w.ctx.cex.actor.sessionId,
      idempotencyKey: 'd2', createdAt: new Date('2026-12-04T08:00:00Z') });
    expect((await badges(w.ctx.warehouse)).awaitingReceipt).toBe(2);
  });

  it('«куда» как в журнале: закупка без toLocationId ждёт приёмки в своей точке', async () => {
    await getDb().insert(documents).values({ type: 'purchase', number: 1, status: 'ordered', locationId: w.loc.warehouse,
      authorUserId: w.ctx.purchaser.actor.userId, sessionId: w.ctx.purchaser.actor.sessionId, idempotencyKey: 'p1',
      createdAt: new Date('2026-12-04T08:00:00Z') });
    expect((await badges(w.ctx.warehouse)).awaitingReceipt).toBe(1);
    expect((await badges(w.ctx.cex)).awaitingReceipt).toBe(0);
  });
});
