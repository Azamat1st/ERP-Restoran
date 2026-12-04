import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// «Правила границ» 5 и 6 держит ESLint: файл-нарушитель даёт ошибку `npm run lint`.
const eslint = new ESLint({ cwd: process.cwd() });

async function rules(code: string, filePath: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId);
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
});
