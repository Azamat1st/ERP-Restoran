// Аудит (ops, декабрь 2026): два процесса сервера — фоновая задача alerts.escalate двумя одновременными вызовами
// (остальные задачи тем же приёмом выдержали — см. «Проверено и выдержало» в scratchpad/audit/ops.md).
// Правильно: два одновременных прохода пишут ровно то же, что один. Красный тест — находка (см. scratchpad/audit/ops.md).
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { raise } from '@/domain/alerts';
import { escalateAlerts } from '@/domain/alerts/handover';
import { withTx } from '@/domain/platform';
import { clock } from '@/domain/platform/clock';
import { makeWorld, resetDb } from '@/testkit';

const T0 = new Date('2026-12-04T07:00:00Z');
const HOUR = 3_600_000;
const later = (hours: number) => new Date(T0.getTime() + hours * HOUR);

async function tableCounts(): Promise<Record<string, number>> {
  const tables = await getDb().execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`);
  const counts: Record<string, number> = {};
  for (const t of tables.rows as { table_name: string }[]) {
    const r = await getDb().execute(sql.raw(`select count(*)::int as n from "${t.table_name}"`));
    counts[t.table_name] = (r.rows[0] as { n: number }).n;
  }
  return counts;
}
const delta = (after: Record<string, number>, before: Record<string, number>) =>
  Object.fromEntries(Object.keys(after).filter((k) => after[k] !== before[k]).map((k) => [k, after[k] - before[k]]));

/** Мир с нуля → подготовка → задача `times` раз одновременно → что прибавилось в таблицах. */
async function written(setup: () => Promise<void>, job: () => Promise<unknown>, times: 1 | 2): Promise<Record<string, number>> {
  await resetDb();
  clock.set(T0); // точки и люди мира заведены в T0, а не «сейчас» машины
  await makeWorld();
  await setup();
  const before = await tableCounts();
  await Promise.all(Array.from({ length: times }, () => job()));
  return delta(await tableCounts(), before);
}

/** Один проход что-то пишет (иначе проверка пустая), а два одновременных пишут ровно столько же. */
async function expectSameAsOnce(setup: () => Promise<void>, job: () => Promise<unknown>): Promise<void> {
  const once = await written(setup, job, 1);
  expect(Object.keys(once).length).toBeGreaterThan(0);
  expect(await written(setup, job, 2)).toEqual(once);
}

describe('аудит: фоновые задачи в двух процессах', () => {
  it('OPS-4: alerts.escalate — два одновременных прохода эскалируют тревогу один раз (одно событие, одно уведомление учредителю)', async () => {
    const setup = async () => { await withTx((tx) => raise(tx, { type: 'statement_missing', dedupeKey: 'statement_missing:audit', at: T0, data: {} })); };
    await expectSameAsOnce(setup, () => withTx((tx) => escalateAlerts(tx, { now: later(49) })));
  });
});
