// Чтение файла импорта товаров: .xlsx (exceljs) или .csv (; или ,). Строка 1 — шапка шаблона, данные — со строки 2.
import ExcelJS from 'exceljs';
import { err, ok } from '@/domain/platform';
import type { Locale, Result } from '@/domain/platform/types';
import { xlsxUnpackGuard } from '@/domain/platform/xlsxGuard';
import { translator } from './translate';

export const IMPORT_COLUMNS = ['name', 'group', 'unit', 'packName', 'packFactor', 'isMeat', 'hasPieces', 'supply'] as const;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;
const FIRST_DATA_ROW = 2;
const fileError = (messageKey: string) => err('VALIDATION', 'errors.validation', { fields: { file: messageKey } });

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text);
    return '';
  }
  return String(value);
}

async function readXlsx(bytes: Uint8Array, width: number): Promise<string[][] | null | 'tooMany'> {
  const guard = await xlsxUnpackGuard(bytes); // до ExcelJS: он распаковывает весь архив раньше проверки числа строк
  if (guard !== 'ok') return guard === 'tooLarge' ? 'tooMany' : null;
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return null; // повреждённый или не-xlsx файл — ответ «Файл не читается»
  }
  const sheet = wb.worksheets[0];
  if (!sheet) return [];
  if (sheet.rowCount - FIRST_DATA_ROW + 1 > IMPORT_MAX_ROWS) return 'tooMany'; // отказ по числу строк до чтения ячеек
  const rows: string[][] = [];
  for (let n = FIRST_DATA_ROW; n <= sheet.rowCount; n += 1) {
    const row = sheet.getRow(n);
    rows.push(Array.from({ length: width }, (_, i) => cellText(row.getCell(i + 1).value).trim()));
  }
  return rows;
}

/** CSV по RFC 4180: кавычки, удвоенные кавычки, переводы строк внутри кавычек; разделитель — ; или , по шапке. */
function readCsv(bytes: Uint8Array, width: number): string[][] {
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  const headerLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (headerLine.match(/;/g)?.length ?? 0) >= (headerLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.slice(FIRST_DATA_ROW - 1).map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim()));
}

/** Ячейки данных по `width` колонок (по умолчанию 8 колонок товаров); пустые строки в конце отброшены. */
export async function readImportFile(fileName: string, bytes: Uint8Array, width: number = IMPORT_COLUMNS.length): Promise<Result<string[][]>> {
  if (bytes.byteLength > IMPORT_MAX_BYTES) return fileError('import.error.tooLarge');
  const ext = fileName.toLowerCase().split('.').pop();
  if (ext !== 'xlsx' && ext !== 'csv') return fileError('import.error.badFormat');
  const rows = ext === 'xlsx' ? await readXlsx(bytes, width) : readCsv(bytes, width);
  if (rows === 'tooMany') return fileError('import.error.tooManyRows');
  if (!rows) return fileError('import.error.badFile');
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows.length > IMPORT_MAX_ROWS ? fileError('import.error.tooManyRows') : ok(rows);
}

/** Шаблон: 8 колонок §6 на языке пользователя, шапка закреплена. */
export async function productImportTemplate(locale: Locale): Promise<Uint8Array> {
  const t = await translator(locale);
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(t('reports.title.products'), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = IMPORT_COLUMNS.map((id) => ({ header: t(`import.col.${id}`), key: id, width: Math.max(14, t(`import.col.${id}`).length + 2) }));
  sheet.getRow(1).font = { bold: true };
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
