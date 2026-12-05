import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { assertMigrationsJournal } from './migrations-journal';

/** SQL-миграции в репозитории (drizzle/). */
export const MIGRATIONS_DIR = path.resolve(process.cwd(), 'drizzle');

/**
 * Применяет все ещё не применённые миграции к базе по адресу url. Повторный запуск ничего не меняет.
 * Сначала сверяет журнал drizzle с файлами: без журнала или с неполным журналом падает, а не применяет «ничего» молча.
 */
export async function runMigrations(url: string): Promise<void> {
  assertMigrationsJournal(MIGRATIONS_DIR);
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await pool.end();
  }
}
