import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { entityEvents } from '@/db/schema';
import { makeWorld, resetDb } from '@/testkit';
import { withTx } from './db';
import { recordEntityEvent } from './events';

async function rejection(query: Promise<unknown>): Promise<string | null> {
  try {
    await query;
    return null;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return e.cause?.message ?? e.message ?? String(error);
  }
}

describe('recordEntityEvent и entity_events (D02)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('пишет событие: сущность, автор из ctx, работник, статусы, причина, данные, время ctx.now; у фоновой проверки автора нет', async () => {
    const w = await makeWorld();
    const at = new Date('2026-12-04T08:15:00Z');
    w.setNow(at);
    const requestId = randomUUID();
    const worker = w.workers.cexWorkers[0].id;
    await withTx((tx) => recordEntityEvent(tx, w.ctx.cex, {
      entity: 'request', entityId: requestId, kind: 'status_changed', fromStatus: 'submitted', toStatus: 'in_progress',
      reason: 'собираем', workerId: worker, data: { lines: 2 },
    }));
    await withTx((tx) => recordEntityEvent(tx, { now: at }, { entity: 'task', entityId: requestId, kind: 'auto_closed' }));

    const rows = await getDb().select().from(entityEvents).orderBy(entityEvents.id);
    expect(rows.map((row) => ({ ...row, id: undefined }))).toEqual([
      { entity: 'request', entityId: requestId, at, actorUserId: w.ctx.cex.actor.userId, workerId: worker, kind: 'status_changed',
        fromStatus: 'submitted', toStatus: 'in_progress', reason: 'собираем', data: { lines: 2 } },
      { entity: 'task', entityId: requestId, at, actorUserId: null, workerId: null, kind: 'auto_closed',
        fromStatus: null, toStatus: null, reason: null, data: null },
    ]);
  });

  it('entity_events — только вставка: UPDATE и DELETE отклоняет база', async () => {
    const w = await makeWorld();
    await withTx((tx) => recordEntityEvent(tx, w.ctx.admin, { entity: 'suggestion', entityId: randomUUID(), kind: 'accepted', toStatus: 'accepted' }));
    const db = getDb();
    expect(await rejection(db.execute(sql`UPDATE entity_events SET kind = 'подмена'`))).toMatch(/только вставка/);
    expect(await rejection(db.execute(sql`DELETE FROM entity_events`))).toMatch(/только вставка/);
    expect(await db.select().from(entityEvents)).toHaveLength(1);
  });
});
