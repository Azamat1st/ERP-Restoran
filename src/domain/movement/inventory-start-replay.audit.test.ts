// АУДИТ (goods), инвариант 10: дубль запроса «Начать подсчёт» (один ключ идемпотентности, два запроса одновременно — повтор сети или прокси)
// получает тот же подсчёт с replayed, а не отказ «подсчёт уже идёт».
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { startInventory } from '@/domain/movement';
import { deactivateRestWorker, makeWorld, resetDb, type World } from '@/testkit';

let w: World;
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error!.code} ${r.error!.messageKey ?? ''}`.trim());

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(new Date('2026-12-04T07:40:00Z'));
});

describe('АУДИТ goods: дубль запроса «Начать подсчёт»', () => {
  it('тот же ключ того же автора дважды одновременно — оба ответа с одним и тем же подсчётом, второй — повтор', async () => {
    for (const ctx of [w.ctx.warehouse, w.ctx.cex, w.ctx.market]) {
      const key = randomUUID();
      const answers = await Promise.all([startInventory(ctx, { idempotencyKey: key }), startInventory(ctx, { idempotencyKey: key })]);
      expect(answers.map(code)).toEqual(['OK', 'OK']);
      expect(new Set(answers.map((a) => (a.ok ? a.data.inventoryId : null))).size).toBe(1);
      expect(answers.filter((a) => a.ok && a.replayed).length).toBe(1);
      const created = await getDb().execute(sql`SELECT count(*)::int AS n FROM documents WHERE idempotency_key = ${key}`);
      expect((created.rows[0] as { n: number }).n).toBe(1);
    }
  });
});
