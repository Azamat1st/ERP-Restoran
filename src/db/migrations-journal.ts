// Сверка журнала drizzle с файлами миграций: мигратор drizzle берёт список только из meta/_journal.json и без него
// или с неполным журналом молча применяет не всё — поэтому db:setup и db:migrate сначала сверяют журнал с файлами.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const JOURNAL = path.join('meta', '_journal.json');

function readJournalTags(dir: string): string[] {
  const file = path.join(dir, JOURNAL);
  if (!existsSync(file)) {
    throw new Error(`Нет журнала миграций ${file}: без него ни одна миграция не применится. Верните файл из git (drizzle/${JOURNAL}).`);
  }
  try {
    const journal = JSON.parse(readFileSync(file, 'utf8')) as { entries?: { tag?: unknown }[] };
    if (!Array.isArray(journal.entries)) throw new Error('нет списка entries');
    return journal.entries.map((e) => String(e.tag));
  } catch (error) {
    throw new Error(`Журнал миграций ${file} не читается (${error instanceof Error ? error.message : String(error)}).`);
  }
}

/** Бросает понятную ошибку, если журнала нет или он не совпадает с файлами drizzle/*.sql. */
export function assertMigrationsJournal(dir: string): void {
  const tags = readJournalTags(dir);
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -'.sql'.length));
  const notInJournal = files.filter((f) => !tags.includes(f)).map((f) => `${f}.sql`);
  const noFile = tags.filter((t) => !files.includes(t));
  if (notInJournal.length === 0 && noFile.length === 0) return;
  const problems = [
    notInJournal.length ? `файлы не записаны в журнал: ${notInJournal.join(', ')} (пересоздайте миграцию через npm run db:generate)` : null,
    noFile.length ? `в журнале нет файлов для записей: ${noFile.join(', ')}` : null,
  ].filter(Boolean).join('; ');
  throw new Error(`Журнал миграций ${path.join(dir, JOURNAL)} не совпадает с файлами: ${problems}. Миграции не применялись.`);
}
