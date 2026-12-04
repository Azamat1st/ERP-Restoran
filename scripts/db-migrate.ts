// npm run db:migrate — применяет миграции к базе DATABASE_URL (по умолчанию erp_dev из .env).
import { runMigrations } from '../src/db/migrate';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Не задан ключ окружения DATABASE_URL (см. .env.example)');
  process.exit(1);
}
await runMigrations(url);
console.log(`Миграции применены: ${new URL(url).pathname.slice(1)}`);
