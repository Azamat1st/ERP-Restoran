// npm run db:setup — создаёт отсутствующие erp_dev, erp_test, erp_e2e и применяет к каждой миграции. Повторный запуск безопасен.
import pg from 'pg';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate';
import { assertMigrationsJournal } from '../src/db/migrations-journal';

const KEYS = ['DATABASE_URL', 'DATABASE_URL_TEST', 'DATABASE_URL_E2E'] as const;
const SAFE_DB_NAME = /^[a-z0-9_]+$/;

async function ensureDatabase(url: string): Promise<string> {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!SAFE_DB_NAME.test(name)) throw new Error(`Недопустимое имя базы: «${name}»`);
  const maintenance = new URL(url);
  maintenance.pathname = '/postgres';
  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    const existing = await client.query('select 1 from pg_database where datname = $1', [name]);
    if (existing.rowCount === 0) {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`Создана база ${name}`);
    }
  } finally {
    await client.end();
  }
  return name;
}

// Журнал сверяется до создания баз: при пропуске миграций не должно остаться пустых баз «как будто готовых».
try {
  assertMigrationsJournal(MIGRATIONS_DIR);
} catch (error) {
  console.error(`db:setup остановлен: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

for (const key of KEYS) {
  const url = process.env[key];
  if (!url) throw new Error(`Не задан ключ окружения ${key} (см. .env.example)`);
  const name = await ensureDatabase(url);
  await runMigrations(url);
  console.log(`${key} → ${name}: миграции применены`);
}
