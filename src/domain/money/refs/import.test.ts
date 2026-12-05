import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx, Result } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import {
  importMoneyRefs, listBankAccounts, listExpenseArticles, listIncomeArticles, listLegalEntities, listTerminals,
  MONEY_IMPORT_COLUMNS, moneyImportTemplate, rublesToKopecks, type MoneyImportKind, upsertLegalEntity, upsertTerminal,
} from './index';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-04T07:00:00Z'));
});
const okData = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};

/** Файл xlsx: шапка шаблона + строки. */
async function xlsx(kind: MoneyImportKind, rows: string[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('s');
  sheet.addRow([...MONEY_IMPORT_COLUMNS[kind]]);
  rows.forEach((r) => sheet.addRow(r));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const run = async (ctx: Ctx, kind: MoneyImportKind, rows: string[][], dryRun: boolean) =>
  importMoneyRefs(ctx, { kind, fileName: 'f.xlsx', bytes: await xlsx(kind, rows), dryRun });

describe('импорт справочников денег', () => {
  it('предпросмотр ничего не пишет, запись создаёт ИП, счёт и терминал; повтор файла ничего не задваивает', async () => {
    const entities = [['ИП Тест Один', '123456789012', 'УСН'], ['ИП Тест Два', '', '']];
    const preview = okData(await run(w.ctx.admin, 'legal_entity', entities, true));
    expect(preview).toMatchObject({ toCreate: 2, toSkip: 0, created: 0, errors: [] });
    const before = okData(await listLegalEntities(w.ctx.admin)).length;
    expect(okData(await listLegalEntities(w.ctx.admin)).length).toBe(before);

    expect(okData(await run(w.ctx.admin, 'legal_entity', entities, false)).created).toBe(2);
    expect(okData(await listLegalEntities(w.ctx.admin)).length).toBe(before + 2);
    const again = okData(await run(w.ctx.admin, 'legal_entity', entities, false));
    expect(again).toMatchObject({ toCreate: 0, toSkip: 2, created: 0 });

    expect(okData(await run(w.ctx.admin, 'bank_account', [['ип тест один', 'Сбер', '70000000000000000001']], false)).created).toBe(1);
    const accounts = okData(await listBankAccounts(w.ctx.admin));
    expect(accounts.filter((a) => a.accountNumber === '70000000000000000001')).toHaveLength(1);

    const point = 'Ресторан 1';
    const terminals = [[point, 'ИП Тест Один', '70000000000000000001', 'T-1']];
    expect(okData(await run(w.ctx.admin, 'terminal', terminals, false)).created).toBe(1);
    expect(okData(await run(w.ctx.admin, 'terminal', terminals, false)).created).toBe(0);
    expect(okData(await listTerminals(w.ctx.admin)).filter((t) => t.reconCode === 'T-1')).toHaveLength(1);
  });

  it('терминал: тот же файл от двух учредителей и правка ячейки не дают дубль; предпросмотр показывает «пропустить»', async () => {
    const terminals = [['Ресторан 1', '[демо] ИП-1', '', 'DUP-1']];
    const before = okData(await listTerminals(w.ctx.admin)).length;
    expect(okData(await run(w.ctx.admin, 'terminal', terminals, false)).created).toBe(1);
    const preview = okData(await run(w.ctx.admin2, 'terminal', terminals, true));
    expect(preview).toMatchObject({ toCreate: 0, toSkip: 1 });
    expect(okData(await run(w.ctx.admin2, 'terminal', terminals, false)).created).toBe(0);
    expect(okData(await listTerminals(w.ctx.admin)).length).toBe(before + 1);
  });

  it('в базе терминал уникален по (точка, ИП, код): прямой дубль — ошибка поля, а не вторая запись', async () => {
    const [existing] = okData(await listTerminals(w.ctx.admin));
    const dup = await upsertTerminal(w.ctx.admin, { idempotencyKey: 'dup-term', locationId: existing.locationId, legalEntityId: existing.legalEntityId, reconCode: existing.reconCode });
    expect(dup.ok ? 'ok' : dup.error.fields?.reconCode).toBe('money.refs.err.reconCodeTaken');
  });

  it('предпросмотр = запись: счёт другого ИП и слишком длинные значения видны до «Записать»', async () => {
    okData(await run(w.ctx.admin, 'bank_account', [['[демо] ИП-1', 'Сбер', '70000000000000000077']], false));
    const wrongAccount = okData(await run(w.ctx.admin, 'terminal', [['Ресторан 1', '[демо] ИП-2', '70000000000000000077', 'X-9']], true));
    expect(wrongAccount.errors).toEqual([{ row: 2, column: 'accountNumber', messageKey: 'money.refs.err.accountOtherEntity' }]);
    const tooLong = okData(await run(w.ctx.admin, 'terminal', [['Ресторан 1', '[демо] ИП-2', '', 'К'.repeat(41)]], true));
    expect(tooLong.errors.map((e) => e.column)).toEqual(['reconCode']);
    const badNumber = okData(await run(w.ctx.admin, 'bank_account', [['[демо] ИП-2', 'Сбер', '12']], true));
    expect(badNumber.errors.map((e) => e.column)).toEqual(['accountNumber']);
    const takenByOther = okData(await run(w.ctx.admin, 'bank_account', [['[демо] ИП-2', 'ВТБ', '70000000000000000077']], true));
    expect(takenByOther.errors).toEqual([{ row: 2, column: 'accountNumber', messageKey: 'money.refs.err.accountNumberTaken' }]);
  });

  it('ошибки строк: пустое имя, неизвестное ИП, повтор в файле, чужой счёт; с ошибками ничего не пишется', async () => {
    okData(await upsertLegalEntity(w.ctx.admin, { idempotencyKey: 'seed-le', name: 'ИП Известный' }));
    const rows = [
      ['', 'Сбер', '70000000000000000002'],
      ['ИП Нет Такого', 'Сбер', '70000000000000000003'],
      ['ИП Известный', 'Сбер', '70000000000000000004'],
      ['ИП Известный', 'ВТБ', '70000000000000000004'],
    ];
    const result = okData(await run(w.ctx.admin, 'bank_account', rows, false));
    expect(result.created).toBe(0);
    expect(result.errors).toEqual([
      { row: 2, column: 'legalEntity', messageKey: 'errors.field.required' },
      { row: 3, column: 'legalEntity', messageKey: 'money.refs.import.err.unknownRef' },
      { row: 5, column: 'legalEntity', messageKey: 'import.error.duplicate' },
    ]);
    expect(okData(await listBankAccounts(w.ctx.admin)).filter((a) => a.accountNumber.startsWith('7000000000000000000'))).toHaveLength(0);
  });

  it('статьи расходов: подкатегория, «общий», порог фото в рублях; ошибки значения', async () => {
    okData(await run(w.ctx.chief, 'expense_article', [['Ремонт', '', 'нет', ''], ['Сантехника', 'Ремонт', 'да', '1 500,50']], false));
    const articles = okData(await listExpenseArticles(w.ctx.chief));
    const parent = articles.find((a) => a.name === 'Ремонт');
    const child = articles.find((a) => a.name === 'Сантехника');
    expect(child).toMatchObject({ parentId: parent?.id, isGeneral: true, receiptPhotoMin: 150050 });
    const bad = okData(await run(w.ctx.chief, 'expense_article', [['Прочее', '', 'может', 'abc']], true));
    expect(bad.errors.map((e) => e.column)).toEqual(['isGeneral', 'receiptPhotoMin']);
  });

  it('арендатор: аренда без арендатора — ошибка, с арендатором — доходная статья', async () => {
    const bad = okData(await run(w.ctx.chief, 'income_article', [['Аренда А', 'да', '', '', '']], true));
    expect(bad.errors).toEqual([{ row: 2, column: 'tenant', messageKey: 'errors.field.required' }]);
    okData(await run(w.ctx.chief, 'income_article', [['Аренда Б', 'да', 'ООО Ромашка', 'Помещение 3', '25000']], false));
    const created = okData(await listIncomeArticles(w.ctx.chief)).find((a) => a.name === 'Аренда Б');
    expect(created).toMatchObject({ isRent: true, tenant: 'ООО Ромашка', expectedAmount: 2500000 });
  });

  it('права: гл. бухгалтер не импортирует ИП, счета и терминалы; учредитель — статьи; чужие роли — FORBIDDEN', async () => {
    const code = async (ctx: Ctx, kind: MoneyImportKind) => {
      const r = await run(ctx, kind, [['X', 'Y', 'Z']], true);
      return r.ok ? 'ok' : r.error.code;
    };
    expect(await code(w.ctx.chief, 'legal_entity')).toBe('FORBIDDEN');
    expect(await code(w.ctx.chief, 'bank_account')).toBe('FORBIDDEN');
    expect(await code(w.ctx.admin, 'expense_article')).toBe('ok');
    expect(await code(w.ctx.rest1, 'terminal')).toBe('FORBIDDEN');
    expect(await code(w.ctx.ipacc, 'income_article')).toBe('FORBIDDEN');
  });

  it('плохой файл: не xlsx и не csv — ошибка файла; csv читается; шаблон содержит колонки вида', async () => {
    const bad = await importMoneyRefs(w.ctx.admin, { kind: 'legal_entity', fileName: 'f.txt', bytes: new Uint8Array([1]), dryRun: true });
    expect(bad.ok ? 'ok' : bad.error.fields?.file).toBe('import.error.badFormat');
    const csv = new TextEncoder().encode('name;inn;taxRegime\nИП Из Csv;;\n');
    expect(okData(await importMoneyRefs(w.ctx.admin, { kind: 'legal_entity', fileName: 'f.csv', bytes: csv, dryRun: true })).toCreate).toBe(1);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await moneyImportTemplate('terminal', 'ru')) as unknown as ArrayBuffer);
    expect(wb.worksheets[0].getRow(1).cellCount).toBe(MONEY_IMPORT_COLUMNS.terminal.length);
  });

  it('рубли в копейки без плавающей точки', () => {
    expect([rublesToKopecks('1 500,5'), rublesToKopecks('0.07'), rublesToKopecks('12'), rublesToKopecks('1,234'), rublesToKopecks('-1')])
      .toEqual([150050, 7, 1200, null, null]);
  });
});
