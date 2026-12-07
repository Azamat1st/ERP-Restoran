import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// «Правила границ» 5 и 6 держит ESLint: файл-нарушитель даёт ошибку `npm run lint`.
const eslint = new ESLint({ cwd: process.cwd() });

async function rules(code: string, filePath: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId);
}


// Чистые файлы, которые импортирует браузер: ни сами, ни через свои импорты не тянут базу, Node и ExcelJS (`import type` не в счёт).
const BROWSER_PURE_FILES = ['src/domain/platform/kopecks.ts', 'src/domain/bank/table.ts', 'src/domain/bank/types.ts', 'src/domain/purchasing/paste.ts', 'src/domain/catalog/units.ts', 'src/domain/platform/result.ts'];
const SERVER_ONLY = [/^@\/db(\/|$)/, /^pg$/, /^drizzle-orm/, /^node:/, /^exceljs$/];
const IMPORT_RE = /^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+'([^']+)'|^\s*import\s+'([^']+)'|\bimport\(\s*'([^']+)'\s*\)/gm;

function localFile(spec: string, from: string): string | null {
  const base = spec.startsWith('@/') ? resolve('src', spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  return base ? ([`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => existsSync(p)) ?? null) : null;
}

/** Серверные импорты файла и всего, что он тянет: «файл → импорт». */
function serverImports(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return [];
  seen.add(file);
  return [...readFileSync(file, 'utf8').matchAll(IMPORT_RE)].flatMap((m) => {
    const spec = m[1] ?? m[2] ?? m[3];
    if (SERVER_ONLY.some((re) => re.test(spec))) return [`${file} → ${spec}`];
    const next = localFile(spec, file);
    return next ? serverImports(next, seen) : [];
  });
}

describe('границы модулей в ESLint', () => {
  it('src/app и src/ui не импортируют drizzle-orm, pg и src/db', async () => {
    expect(await rules("import { sql } from 'drizzle-orm';\nexport const q = sql;\n", 'src/app/x/page.ts')).toContain('no-restricted-imports');
    expect(await rules("import { getDb } from '@/db/client';\nexport const d = getDb;\n", 'src/ui/kit/X.ts')).toContain('no-restricted-imports');
    expect(await rules("import { users } from '../../db/schema';\nexport const u = users;\n", 'src/app/a/b.ts')).toContain('no-restricted-imports');
    expect(await rules("import { Pool } from 'pg';\nexport const p = Pool;\n", 'src/app/api/x/route.ts')).toContain('no-restricted-imports');
  });

  it('src/i18n и src/proxy.ts — тоже веб-слой: без drizzle-orm и @/db', async () => {
    expect(await rules("import { getDb } from '@/db/client';\nexport const d = getDb;\n", 'src/i18n/x.ts')).toContain('no-restricted-imports');
    expect(await rules("import { sql } from 'drizzle-orm';\nexport const q = sql;\n", 'src/proxy.ts')).toContain('no-restricted-imports');
  });

  it('src/app и src/ui могут звать функции и типы домена', async () => {
    expect(await rules("import { ok } from '@/domain/platform/result';\nexport const r = ok(1);\n", 'src/app/x/page.ts')).toEqual([]);
  });

  it('src/domain не импортирует src/app, src/ui, React и Next', async () => {
    expect(await rules("import { Screen } from '@/ui/kit/Screen';\nexport const s = Screen;\n", 'src/domain/ledger/x.ts')).toContain('no-restricted-imports');
    expect(await rules("import page from '../../app/page';\nexport const p = page;\n", 'src/domain/ledger/x.ts')).toContain('no-restricted-imports');
    expect(await rules("import { cookies } from 'next/headers';\nexport const c = cookies;\n", 'src/domain/identity/x.ts')).toContain('no-restricted-imports');
  });

  it('new Date() и Date.now() в src/domain запрещены, кроме clock; разбор даты разрешён', async () => {
    expect(await rules('export const now = new Date();\n', 'src/domain/ledger/x.ts')).toContain('no-restricted-syntax');
    expect(await rules('export const now = Date.now();\n', 'src/domain/alerts/x.ts')).toContain('no-restricted-syntax');
    expect(await rules('export const now = new Date();\n', 'src/domain/platform/clock.ts')).not.toContain('no-restricted-syntax');
    expect(await rules("export const d = new Date('2026-12-04T00:00:00Z');\n", 'src/domain/ledger/x.ts')).toEqual([]);
  });

  it('чистые файлы браузера не тянут @/db, pg, drizzle-orm, node: и exceljs — ни сами, ни через импорты', () => {
    expect(BROWSER_PURE_FILES.flatMap((f) => serverImports(resolve(f)))).toEqual([]);
  });
});
