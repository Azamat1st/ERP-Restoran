import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, documents, notifications, purchaseTasks, requestLines, requests } from '@/db/schema';
import { buildCtx } from '@/domain/identity';
import { clock } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { countMyTasks, listMyTasks, listTaskSources, registerTaskSource } from './tasks';

let w: World;

/** Те же фикстуры, что у badges.test: команд тревог, задач, заявок ещё нет — строки идут прямо в базу. */
async function seed() {
  const db = getDb();
  const now = clock.now();
  await db.insert(alerts).values([
    { type: 'price_growth', status: 'open', dedupeKey: 'a1', data: {}, createdAt: now },
    { type: 'price_growth', status: 'waiting_explanation', dedupeKey: 'a2', data: {}, createdAt: now, responsibleUserId: w.ctx.purchaser.actor.userId },
    { type: 'price_growth', status: 'resolved', dedupeKey: 'a3', data: {}, createdAt: now },
  ]);
  await db.insert(notifications).values([
    { userId: w.ctx.admin.actor.userId, kind: 'alert_new', payload: {}, createdAt: now },
    { userId: w.ctx.admin.actor.userId, kind: 'alert_new', payload: {}, createdAt: now, readAt: now },
    { userId: w.ctx.warehouse.actor.userId, kind: 'incoming', payload: {}, createdAt: now },
  ]);
  await db.insert(purchaseTasks).values([
    { productId: w.products.milk, qty: 5, toLocationId: w.loc.warehouse, origin: 'min_stock', status: 'open', createdAt: now },
    { productId: w.products.rice, qty: 5, toLocationId: w.loc.warehouse, origin: 'request', status: 'open', createdAt: now },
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

describe('«Задачи»: число = строкам', () => {
  it('у каждой роли мира и у каждого источника count равен длине list; без данных везде ноль', async () => {
    const keys = Object.keys(w.ctx) as (keyof World['ctx'])[];
    for (const withData of [false, true]) {
      if (withData) await seed();
      for (const key of keys) {
        const ctx = await buildCtx(w.ctx[key].actor, clock.now(), null);
        const all = await listMyTasks(ctx);
        expect(all.ok && all.data.items.length, key).toBe(await countMyTasks(ctx));
        for (const source of listTaskSources()) {
          const rows = await listMyTasks(ctx, { source: source.id });
          expect(rows.ok && rows.data.items.length, `${key}:${source.id}`).toBe(await countMyTasks(ctx, { source: source.id }));
        }
        // без данных пусто, кроме «Сдать отчёт дня» (вчера и сегодня) у точек и «Загрузить выписку» у бух. по ИП: их не засеять, они есть всегда
        if (!withData) expect(await countMyTasks(ctx), key).toBe((await countMyTasks(ctx, { source: 'cash.report_due' })) + (await countMyTasks(ctx, { source: 'bank.statement_due' })) + (await countMyTasks(ctx, { source: 'bank.week_close' })));
      }
    }
  });

  it('данные видят только те, кого они касаются', async () => {
    await seed();
    const at = async (key: keyof World['ctx'], value: string | null = null) => countMyTasks(await buildCtx(w.ctx[key].actor, clock.now(), value));
    expect(await at('admin')).toBe(2 + 1); // две открытые тревоги и одно непрочитанное уведомление
    expect(await at('purchaser')).toBe(2 + 1); // две задачи и «спросили» (тревога с ним ответственным)
    expect(await at('warehouse')).toBe(1 + 1 + 1); // приёмка, сборка и уведомление
    expect(await at('rest2')).toBe(2); // только «Сдать отчёт дня» за вчера и сегодня (cash.report_due)
    expect(await at('cex')).toBe(0);
    expect(await at('admin', w.loc.warehouse)).toBe(3 + 1 + 1); // тревоги и уведомление + приёмка и сборка «за склад»
    const ctx = await buildCtx(w.ctx.purchaser.actor, clock.now(), null);
    expect(await countMyTasks(ctx, { source: 'min_stock' })).toBe(1);
    expect(await countMyTasks(ctx, { source: 'request' })).toBe(1);
    expect(await countMyTasks(ctx, { group: 'do' })).toBe(2);
  });

  it('источник вне пространства не считается; просроченное сверху; limit обрезает, total — нет', async () => {
    registerTaskSource({ id: 'test.cash', workspaces: ['cash'], group: 'do', count: async () => 2,
      list: async () => [{ id: 'a', titleKey: 'k', href: '/x', at: '2026-12-01T00:00:00.000Z' }, { id: 'b', titleKey: 'k', href: '/x', at: '2026-12-02T00:00:00.000Z', overdue: true }] });
    const cash = await buildCtx(w.ctx.cashman.actor, clock.now(), null);
    const rows = await listMyTasks(cash, { limit: 1 });
    expect(rows.ok && rows.data.items.map((r) => r.id)).toEqual(['b']);
    expect(rows.ok && rows.data.total).toBe(2);
    expect(await countMyTasks(await buildCtx(w.ctx.admin.actor, clock.now(), null), { source: 'test.cash' })).toBe(0);
  });
});
