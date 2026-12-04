import { existsSync } from 'node:fs';
import path from 'node:path';

// Перед прогоном Vitest применяет миграции к erp_test (§18).
export default async function globalSetup(): Promise<void> {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error('Не задан ключ окружения DATABASE_URL_TEST — тестовая база неизвестна');
  if (!existsSync(path.resolve('drizzle/meta/_journal.json'))) return;
  const { runMigrations } = await import('../db/migrate');
  await runMigrations(url);
}
