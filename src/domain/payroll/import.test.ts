import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { employees } from '@/db/schema';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import { commitEmployeesImport, employeesImportTemplateCsv, previewEmployeesImport, type ImportPreview } from './index';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-04T07:00:00Z'));
});

const HEAD = 'fullName;phone;position;employment;location;citizenship;rateKind;rateAmount;hireDate';
const file = (...rows: string[]) => ({ fileName: 'staff.csv', bytes: new TextEncoder().encode([HEAD, ...rows].join('\n')) });
const preview = async (ctx = w.ctx.chief, ...rows: string[]): Promise<ImportPreview> => {
  const r = await previewEmployeesImport(ctx, file(...rows));
  if (!r.ok) throw new Error(r.error.messageKey);
  return r.data;
};

describe('импорт сотрудников', () => {
  it('предпросмотр: хорошие строки и ошибки по номеру строки и колонке; шаблон читается сам', async () => {
    const p = await preview(w.ctx.chief,
      '[демо] Иванов;+7 900 111-22-33;Повар;официально;Ресторан 1;РФ;оклад;60 000,50;01.12.2026',
      ';123;;вообще;Нет такой;РФ;час;abc;2026-13-40',
      '[демо] Петров;;Бармен;неофициально;;;;;2026-12-02');
    expect(p.total).toBe(3);
    expect(p.rows.map((r) => r.row)).toEqual([2, 4]);
    expect(p.rows[0]).toMatchObject({ locationId: w.loc.rest1, rateKind: 'monthly', rateAmount: 60_000_50, hireDate: '2026-12-01' });
    expect(p.errors.filter((e) => e.row === 3).map((e) => e.column).sort()).toEqual(['employment', 'fullName', 'hireDate', 'location', 'phone', 'position', 'rateAmount']);
    const tpl = await previewEmployeesImport(w.ctx.chief, { fileName: 'tpl.csv', bytes: new TextEncoder().encode(employeesImportTemplateCsv().replace(/^[^\n]*\n/, `${HEAD}\n`)) });
    expect(tpl.ok && tpl.data.errors).toEqual([]);
  });

  it('гл. бухгалтер грузит заявками, учредитель — действующими карточками; повтор ключа без дублей', async () => {
    const key = randomUUID();
    const rows = (await preview(w.ctx.chief, '[демо] Иванов;+7 900 111-22-33;Повар;неофициально;Ресторан 1;РФ;день;2500;2026-12-01')).rows;
    const byChief = await commitEmployeesImport(w.ctx.chief, { idempotencyKey: key, rows });
    expect(byChief.ok && byChief.data).toMatchObject({ created: 1, failed: [] });
    expect((await getDb().select().from(employees).where(eq(employees.fullName, '[демо] Иванов')))[0].status).toBe('pending');
    const again = await commitEmployeesImport(w.ctx.chief, { idempotencyKey: key, rows });
    expect(again.ok && again.data).toMatchObject({ created: 0, replayed: 1 });
    const byAdmin = await commitEmployeesImport(w.ctx.admin, { idempotencyKey: randomUUID(), employerLegalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1,
      rows: rows.map((r) => ({ ...r, fullName: '[демо] Сидоров', phone: '+7 900 999-88-77' })) });
    expect(byAdmin.ok && byAdmin.data.created).toBe(1);
    expect((await getDb().select().from(employees).where(eq(employees.fullName, '[демо] Сидоров')))[0].status).toBe('active');
  });

  it('управляющий, закупщик и бухгалтер по ИП не грузят; чужой формат — ошибка файла', async () => {
    for (const ctx of [w.ctx.rest1, w.ctx.purchaser, w.ctx.ipacc, w.ctx.cashman]) {
      const r = await previewEmployeesImport(ctx, file());
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
      const c = await commitEmployeesImport(ctx, { idempotencyKey: randomUUID(), rows: [] });
      expect(!c.ok && c.error.code).toBe('FORBIDDEN');
    }
    const bad = await previewEmployeesImport(w.ctx.chief, { fileName: 'staff.pdf', bytes: new Uint8Array([1]) });
    expect(!bad.ok && bad.error.fields).toMatchObject({ file: 'payroll.import.badFormat' });
  });
});
