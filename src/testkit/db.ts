import { rm } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { clock } from '@/domain/platform/clock';
import { config } from '@/domain/platform/config';

const DISPOSABLE_DB = /_(test|e2e)$/;

/** Очищает все таблицы (TRUNCATE), сбрасывает последовательности номеров, часы и тестовые фото. */
export async function resetDb(): Promise<void> {
  const db = getDb();
  const current = await db.execute<{ name: string }>(sql`select current_database() as name`);
  const name = current.rows[0]?.name ?? '';
  if (!DISPOSABLE_DB.test(name)) throw new Error(`resetDb отказался чистить базу «${name}»: только *_test и *_e2e`);

  const tables = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public'`);
  if (tables.rows.length > 0) {
    const list = tables.rows.map((row) => `"${row.tablename}"`).join(', ');
    await db.execute(sql.raw(`TRUNCATE ${list} RESTART IDENTITY CASCADE`));
  }
  const sequences = await db.execute<{ name: string }>(
    sql`select sequence_name as name from information_schema.sequences where sequence_schema = 'public'`,
  );
  for (const row of sequences.rows) await db.execute(sql.raw(`ALTER SEQUENCE "${row.name}" RESTART`));

  clock.set(null);
  await rm(config.uploadDir, { recursive: true, force: true });
}
