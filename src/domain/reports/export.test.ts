import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { exportReport, REPORTS, type ReportDefinition, type ReportQuery } from './index';

let w: World;
const original = REPORTS.received;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const asLocale = (ctx: Ctx, locale: 'ru' | 'uz'): Ctx => ({ ...ctx, actor: { ...ctx.actor, locale } });

async function readBack(result: Awaited<ReturnType<typeof exportReport>>) {
  if (!result.ok) throw new Error(result.error.code);
  const chunks: Uint8Array[] = [];
  const reader = result.data.stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
  return { wb, fileName: result.data.fileName };
}

/** Подмена запроса отчёта `received` (его запрос — таск 07): строки с деньгами и итогами, и «больше 100 000 строк». */
function fakeReceived(rows: Record<string, unknown>[], count = rows.length, totals: Record<string, unknown> = {}): void {
  const key = (r: Record<string, unknown>): [string, string] => [String(r.product), String(r.id)];
  const query: ReportQuery = {
    page: async ({ after, limit }) => {
      const start = after ? rows.findIndex((r) => r.id === after[1]) + 1 : 0;
      const slice = rows.slice(start, start + limit);
      return { rows: slice, keys: slice.map(key) };
    },
    count: async () => count,
    totals: async () => totals,
  };
  (REPORTS as Record<string, ReportDefinition>).received = { ...original, query };
}

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});
afterEach(() => {
  (REPORTS as Record<string, ReportDefinition>).received = original;
});

describe('exportReport — .xlsx по определению отчёта (§12)', () => {
  it('лист по отчёту, шапка на языке, закреплена, автофильтр, ширина, даты Excel в поясе бизнеса, второй лист «Фильтры»', async () => {
    const { wb, fileName } = await readBack(await exportReport(w.ctx.admin, { reportId: 'users', filters: { location: w.loc.rest1 } }));
    expect(fileName).toBe('Сотрудники_2026-12-04.xlsx');
    const sheet = wb.worksheets[0];
    expect(sheet.name).toBe('Сотрудники');
    expect(sheet.getRow(1).values).toEqual([undefined, 'ФИО', 'Логин', 'Роль', 'Точка', 'Язык', 'Активен', 'Ждёт смены пароля', 'Создан']);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(sheet.autoFilter).toBeTruthy();
    expect(sheet.getColumn(7).width).toBeGreaterThanOrEqual('Ждёт смены пароля'.length);
    expect(sheet.rowCount).toBe(2);
    expect(sheet.getRow(2).getCell(3).value).toBe('Управляющий');
    expect(sheet.getRow(2).getCell(6).value).toBe('да');
    const created = sheet.getRow(2).getCell(8);
    expect(created.value).toBeInstanceOf(Date);
    expect((created.value as Date).toISOString()).toBe('2026-12-04T13:00:00.000Z'); // 08:00 UTC = 13:00 в Ташкенте
    expect(created.numFmt).toContain('yyyy');
    const filters = wb.getWorksheet('Фильтры')!;
    const cells = filters.getSheetValues().flat().map(String);
    expect(cells).toContain('Админ 1');
    expect(cells).toContain('Ресторан 1');
  });

  it('скрытый фильтр (выдача подотчёта у закупок) не попадает в лист «Фильтры»', async () => {
    const { wb } = await readBack(await exportReport(w.ctx.admin, { reportId: 'purchases', filters: {} }));
    const cells = wb.getWorksheet('Фильтры')!.getSheetValues().flat().map(String);
    expect(cells).toContain('Админ 1');
    expect(cells).not.toContain('Выдача подотчёта');
  });

  it('на узбекском — заголовки и подписи на узбекском', async () => {
    const { wb } = await readBack(await exportReport(asLocale(w.ctx.admin, 'uz'), { reportId: 'locations', filters: {} }));
    expect(wb.worksheets[0].name).toBe('Nuqtalar');
    expect(wb.worksheets[0].getRow(1).values).toEqual([undefined, 'Nomi', 'Turi', 'Sex turi', 'Qoldiq yuritadi', 'Faol', 'Vaqtinchalik nom']);
    expect(wb.getWorksheet('Filtrlar')).toBeTruthy();
  });

  it('количества — числа с 3 знаками; деньги — числа с разделителем тысяч; строка итогов; имя <отчёт>_<с>_<по>', async () => {
    fakeReceived([
      { id: 'a', location: 'Ресторан 1', product: 'Рис', unit: 'kg', qty: 12.5, value: 1_234_567 },
      { id: 'b', location: 'Ресторан 1', product: 'Молоко', unit: 'l', qty: 3, value: 100_000 },
    ], 2, { value: 9_999_900 });
    const period = { from: '2026-12-01', to: '2026-12-04' };
    const { wb, fileName } = await readBack(await exportReport(w.ctx.admin, { reportId: 'received', filters: { period } }));
    expect(fileName).toBe('Получено за период_2026-12-01_2026-12-04.xlsx');
    const sheet = wb.worksheets[0];
    const qty = sheet.getRow(2).getCell(4);
    expect(qty.value).toBe(12.5);
    expect(qty.numFmt).toBe('0.000');
    const money = sheet.getRow(2).getCell(5);
    expect(money.value).toBe(12345.67);
    expect(money.numFmt).toBe('#,##0.00');
    expect(sheet.getRow(2).getCell(3).value).toBe('кг');
    const totals = sheet.getRow(4);
    expect(totals.getCell(1).value).toBe('Итого');
    expect(totals.getCell(5).value).toBe(99999); // из query.totals, как на экране, а не сумма строк (13 345,67)
  });

  it('больше 1000 строк — продолжение по курсору: в файле все строки по порядку, без повторов и пропусков', async () => {
    const n = 2345;
    const rows = Array.from({ length: n }, (_, i) => ({ id: `r${String(i).padStart(5, '0')}`, location: 'Ресторан 1',
      product: `Товар ${String(i).padStart(5, '0')}`, unit: 'kg', qty: i, value: 100 }));
    fakeReceived(rows, n, { value: n * 100 });
    const { wb } = await readBack(await exportReport(w.ctx.admin, { reportId: 'received', filters: { period: { from: '2026-12-01', to: '2026-12-04' } } }));
    const sheet = wb.worksheets[0];
    expect(sheet.rowCount).toBe(1 + n + 1);
    expect(Array.from({ length: n }, (_, i) => sheet.getRow(i + 2).getCell(4).value)).toEqual(rows.map((r) => r.qty));
    expect(sheet.getRow(n + 2).getCell(1).value).toBe('Итого');
  });

  it('больше 100 000 строк → VALIDATION «Слишком много строк»', async () => {
    fakeReceived([], 100_001);
    const result = await exportReport(w.ctx.admin, { reportId: 'received', filters: { period: { from: '2026-01-01', to: '2026-12-04' } } });
    expect(result.ok ? null : result.error).toMatchObject({ code: 'VALIDATION', messageKey: 'reports.export.too_many_rows' });
  });

  it('нет доступа → FORBIDDEN; отчёт без запроса → NOT_FOUND', async () => {
    expect(code(await exportReport(w.ctx.purchaser, { reportId: 'users', filters: {} }))).toBe('FORBIDDEN');
    // После таска 11 у всех отчётов есть запрос — отчёт без запроса подставляется на время проверки (afterEach возвращает received).
    (REPORTS as Record<string, ReportDefinition>).received = { ...original, query: undefined };
    expect(code(await exportReport(w.ctx.admin, { reportId: 'received', filters: {} }))).toBe('NOT_FOUND');
  });
});
