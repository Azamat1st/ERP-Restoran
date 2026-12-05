import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertMigrationsJournal } from './migrations-journal';
import { MIGRATIONS_DIR } from './migrate';

// Миграции не пропускаются молча: без журнала drizzle или с журналом, не совпадающим с файлами, db:setup и db:migrate падают.
const dirs: string[] = [];
function migrationsDir(files: string[], journalTags: string[] | null): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'erp-migrations-'));
  dirs.push(dir);
  for (const f of files) writeFileSync(path.join(dir, f), 'select 1;');
  mkdirSync(path.join(dir, 'meta'));
  if (journalTags) {
    const entries = journalTags.map((tag, idx) => ({ idx, version: '7', when: 0, tag, breakpoints: true }));
    writeFileSync(path.join(dir, 'meta', '_journal.json'), JSON.stringify({ version: '7', dialect: 'postgresql', entries }));
  }
  return dir;
}
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('assertMigrationsJournal', () => {
  it('журнал совпадает с файлами — проходит; настоящий drizzle/ тоже', () => {
    expect(() => assertMigrationsJournal(migrationsDir(['0000_a.sql', '0001_b.sql'], ['0000_a', '0001_b']))).not.toThrow();
    expect(() => assertMigrationsJournal(MIGRATIONS_DIR)).not.toThrow();
  });

  it('нет _journal.json — падает с понятным сообщением', () => {
    expect(() => assertMigrationsJournal(migrationsDir(['0000_a.sql'], null))).toThrow(/_journal\.json/);
  });

  it('файл миграции не записан в журнал — падает и называет файл', () => {
    expect(() => assertMigrationsJournal(migrationsDir(['0000_a.sql', '0001_b.sql'], ['0000_a']))).toThrow(/0001_b\.sql/);
  });

  it('запись журнала без файла — падает и называет запись', () => {
    expect(() => assertMigrationsJournal(migrationsDir(['0000_a.sql'], ['0000_a', '0001_gone']))).toThrow(/0001_gone/);
  });

  it('журнал не JSON — падает с понятным сообщением', () => {
    const dir = migrationsDir(['0000_a.sql'], null);
    writeFileSync(path.join(dir, 'meta', '_journal.json'), '{ broken');
    expect(() => assertMigrationsJournal(dir)).toThrow(/_journal\.json/);
  });
});
