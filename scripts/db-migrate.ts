// npm run db:migrate — применяет миграции к базе DATABASE_URL (по умолчанию erp_dev из .env).
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate';
import { assertMigrationsJournal } from '../src/db/migrations-journal';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Не задан ключ окружения DATABASE_URL (см. .env.example)');
  process.exit(1);
}
try {
  assertMigrationsJournal(MIGRATIONS_DIR);
  await runMigrations(url);
} catch (error) {
  console.error(`Миграции не применены: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
console.log(`Миграции применены: ${new URL(url).pathname.slice(1)}`);
