// Файл 1С по зарплате (M.3.12): формат заказчика неизвестен — шаблон ERP (xlsx). Образец заказчика заменит только этот адаптер.
import ExcelJS from 'exceljs';
import { MAX_XLSX_ROWS, MAX_XLSX_UNPACKED_BYTES, declaredUnpackedBytes } from '@/domain/bank/parseXlsx';
import { toKopecks } from '@/domain/platform/kopecks';
import { err, ok } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';

export type OfficialPayFormat = 'erp_template';
export type OfficialPayLine = { rowNo: number; fullName: string; inn: string | null; card: number; ndfl: number; contributions: number };
export type OfficialRowError = { row: number; column: string; messageKey: string };
export type ParsedOfficialFile = { lines: OfficialPayLine[]; errors: OfficialRowError[]; total: number };

/** Заголовки шаблона по порядку; ИП и месяц называет вызывающий — файл их не несёт. */
export const OFFICIAL_HEADERS = ['ФИО', 'ИНН сотрудника', 'На карту', 'НДФЛ', 'Взносы'] as const;
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/ё/g, 'е').trim();
const cellText = (v: ExcelJS.CellValue): string => (v !== null && typeof v === 'object' && 'result' in v ? String(v.result ?? '') : String(v ?? '')).trim();

function amountOf(raw: string, row: number, column: string, errors: OfficialRowError[], required: boolean): number {
  if (raw === '') { if (required) errors.push({ row, column, messageKey: 'payroll.official.err.amountRequired' }); return 0; }
  const k = toKopecks(raw.replace(/\s/g, ''));
  if (k === null || k < 0) { errors.push({ row, column, messageKey: 'payroll.official.err.amountInvalid' }); return 0; }
  return k;
}

/** Разбор шаблона: ошибки строк — списком (номер строки листа, колонка, ключ перевода); хотя бы одна ошибка — файл не принимается. */
export async function parseOfficialPayFile(format: OfficialPayFormat, bytes: Uint8Array): Promise<Result<ParsedOfficialFile>> {
  if (format !== 'erp_template') return err('VALIDATION', 'payroll.official.err.format');
  const unpacked = declaredUnpackedBytes(bytes);
  if (unpacked === null || unpacked > MAX_XLSX_UNPACKED_BYTES) return err('VALIDATION', 'payroll.official.err.file');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer); } catch { return err('VALIDATION', 'payroll.official.err.file'); }
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount > MAX_XLSX_ROWS) return err('VALIDATION', 'payroll.official.err.file');
  const head = ws.getRow(1);
  const ok1 = OFFICIAL_HEADERS.every((h, i) => norm(cellText(head.getCell(i + 1).value)) === norm(h));
  if (!ok1) return err('VALIDATION', 'payroll.official.err.headers');
  const lines: OfficialPayLine[] = []; const errors: OfficialRowError[] = [];
  let total = 0;
  for (let r = 2; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const cells = OFFICIAL_HEADERS.map((_, i) => cellText(row.getCell(i + 1).value));
    if (cells.every((c) => c === '')) continue;
    total += 1;
    const before = errors.length;
    const fullName = cells[0];
    if (fullName === '') errors.push({ row: r, column: OFFICIAL_HEADERS[0], messageKey: 'payroll.official.err.nameRequired' });
    const inn = cells[1].replace(/\s/g, '');
    if (inn !== '' && !/^\d{10,12}$/.test(inn)) errors.push({ row: r, column: OFFICIAL_HEADERS[1], messageKey: 'payroll.official.err.innInvalid' });
    const card = amountOf(cells[2], r, OFFICIAL_HEADERS[2], errors, true);
    const ndfl = amountOf(cells[3], r, OFFICIAL_HEADERS[3], errors, false);
    const contributions = amountOf(cells[4], r, OFFICIAL_HEADERS[4], errors, false);
    if (errors.length === before) lines.push({ rowNo: r, fullName, inn: inn === '' ? null : inn, card, ndfl, contributions });
  }
  if (total === 0) return err('VALIDATION', 'payroll.official.err.empty');
  return ok({ lines, errors, total });
}

/** Шаблон ERP с заведомо ненастоящей строкой «[демо]»: образца 1С у заказчика пока нет. */
export async function officialTemplateBytes(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('1С');
  ws.addRow([...OFFICIAL_HEADERS]);
  ws.addRow(['[демо] Иванов Иван Иванович', '000000000000', '8000.00', '1200.00', '2400.00']);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
