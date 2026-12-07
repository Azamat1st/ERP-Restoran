// Выписка Excel: шаблон ERP (дата, номер, приход, расход, контрагент, ИНН, счёт контрагента, назначение). Счёт файл не несёт — его называет вызывающий.
import ExcelJS from 'exceljs';
import { err, ok } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import { toKopecks } from '@/domain/platform/kopecks';
import { toIsoDate } from './parse1c';
import { MAX_STATEMENT_ROWS, type ParsedLine, type ParsedStatement } from './types';

const HEADERS = { date: 'дата', number: 'номер', income: 'приход', expense: 'расход', name: 'контрагент', inn: 'инн', account: 'счет контрагента', purpose: 'назначение' } as const;
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/ё/g, 'е').trim();

/** Предел строк листа и распакованного размера: bomb-файл не должен разворачиваться целиком до проверки. */
export const MAX_XLSX_ROWS = MAX_STATEMENT_ROWS;
export const MAX_XLSX_UNPACKED_BYTES = 64 * 1024 * 1024;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

/** Сумма распакованных размеров по оглавлению zip (без распаковки); не zip или битое оглавление — null. */
export function declaredUnpackedBytes(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 22 - 0xffff); i -= 1) if (view.getUint32(i, true) === EOCD_SIGNATURE) { eocd = i; break; }
  if (eocd < 0) return null;
  const entries = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = 0; n < entries; n += 1) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== CENTRAL_SIGNATURE) return null;
    total += view.getUint32(at + 24, true);
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return total;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v && typeof v === 'object' && 'result' in v) return String(v.result ?? '');
  return String(v ?? '').trim();
}

export async function parseStatementXlsx(bytes: Uint8Array, accountNumber: string): Promise<Result<ParsedStatement>> {
  const unpacked = declaredUnpackedBytes(bytes);
  if (unpacked === null) return err('VALIDATION', 'bank.err.notXlsx');
  if (unpacked > MAX_XLSX_UNPACKED_BYTES) return err('VALIDATION', 'bank.err.tooManyRows', { meta: { max: MAX_XLSX_ROWS } });
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(bytes as unknown as ArrayBuffer); } catch { return err('VALIDATION', 'bank.err.notXlsx'); }
  const sheet = book.worksheets[0];
  if (!sheet) return err('VALIDATION', 'bank.err.notXlsx');
  if (sheet.rowCount > MAX_XLSX_ROWS + 1) return err('VALIDATION', 'bank.err.tooManyRows', { meta: { max: MAX_XLSX_ROWS } });
  const cols = new Map<string, number>();
  sheet.getRow(1).eachCell((c, i) => { cols.set(norm(c.value), i); });
  const col = (key: keyof typeof HEADERS) => cols.get(HEADERS[key]);
  if (!col('date') || !col('income') || !col('expense')) return err('VALIDATION', 'bank.err.badHeader');
  const lines: ParsedLine[] = [];
  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const at = (k: keyof typeof HEADERS) => (col(k) ? cellText(row.getCell(col(k)!).value) : '');
    if (!at('date') && !at('income') && !at('expense')) continue;
    const date = toIsoDate(at('date'));
    const income = toKopecks(at('income') || '0'); const expense = toKopecks(at('expense') || '0');
    if (!date || income === null || expense === null || (income > 0) === (expense > 0)) return err('VALIDATION', 'bank.err.badRow', { meta: { row: r } });
    lines.push({ date, docNumber: at('number') || null, direction: income > 0 ? 'in' : 'out', amount: income > 0 ? income : expense,
      name: at('name') || null, inn: at('inn') || null, account: at('account') || null, purpose: at('purpose') || null });
  }
  if (lines.length === 0) return err('VALIDATION', 'bank.err.empty');
  const dates = lines.map((l) => l.date).sort();
  return ok({ accountNumber, periodFrom: dates[0], periodTo: dates[dates.length - 1], opening: null, totalIn: null, totalOut: null, closing: null, lines });
}
