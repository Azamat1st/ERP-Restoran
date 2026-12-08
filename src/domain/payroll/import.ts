// Импорт сотрудников из Excel / CSV (M-71): предпросмотр с ошибками по строкам, затем загрузка. От гл. бухгалтера — заявками
// (как «Добавить сотрудника»), от учредителя — сразу карточками. Образец — импорт товаров первого круга.
import ExcelJS from 'exceljs';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { locations } from '@/db/schema';
import { idempotentId } from '@/domain/identity/idempotency';
import { err, ok, withTx } from '@/domain/platform';
import { toKopecks } from '@/domain/platform/kopecks';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { xlsxUnpackGuard } from '@/domain/platform/xlsxGuard';
import { approveRequestAsFounder, submitEmployee, type HireInput, type RateInput } from './people';
import { isForeignCitizenship, normalizePhone } from './shared';
import { RATE_KINDS, type EmploymentKind, type RateKind } from './types';

export const EMPLOYEE_IMPORT_COLUMNS = ['fullName', 'phone', 'position', 'employment', 'location', 'citizenship', 'rateKind', 'rateAmount', 'hireDate'] as const;
export const EMPLOYEE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const EMPLOYEE_IMPORT_MAX_ROWS = 1000;
const FIRST_DATA_ROW = 2;

export type ImportRow = { row: number; fullName: string; phone: string; position: string; employment: EmploymentKind; locationId: Id | null; locationName: string;
  citizenship: string; rateKind: RateKind | null; rateAmount: number | null; hireDate: string };
export type ImportError = { row: number; column: string; messageKey: string };
export type ImportPreview = { rows: ImportRow[]; errors: ImportError[]; total: number };

const EMPLOYMENT_ALIASES: Record<string, EmploymentKind> = { official: 'official', 'официально': 'official', 'официальный': 'official', unofficial: 'unofficial', 'неофициально': 'unofficial', 'неофициальный': 'unofficial' };
const RATE_ALIASES: Record<string, RateKind> = { monthly: 'monthly', 'оклад': 'monthly', day: 'day', 'день': 'day', shift: 'shift', 'смена': 'shift', hour: 'hour', 'час': 'hour', piece: 'piece', 'штука': 'piece' };

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((p) => p.text).join('');
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text);
    return '';
  }
  return String(value);
}

async function readXlsx(bytes: Uint8Array): Promise<string[][] | null> {
  if ((await xlsxUnpackGuard(bytes)) !== 'ok') return null; // до ExcelJS: он распаковывает весь архив раньше проверки числа строк
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer); } catch { return null; }
  const sheet = wb.worksheets[0];
  if (!sheet) return [];
  const rows: string[][] = [];
  for (let n = FIRST_DATA_ROW; n <= sheet.rowCount; n += 1) rows.push(EMPLOYEE_IMPORT_COLUMNS.map((_, i) => cellText(sheet.getRow(n).getCell(i + 1).value).trim()));
  return rows;
}

function readCsv(bytes: Uint8Array): string[][] {
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  const head = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (head.match(/;/g)?.length ?? 0) >= (head.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.slice(1).map((r) => EMPLOYEE_IMPORT_COLUMNS.map((_, i) => (r[i] ?? '').trim()));
}

function parseDate(raw: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const dmy = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : [];
  if (!y) return null;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d) ? `${y}-${m}-${d}` : null;
}
/** «1 234,50» или «1234.5» → копейки общим правилом рублей (`toKopecks`); не число, больше двух знаков после запятой или не больше нуля — null. */
function parseRubles(raw: string): number | null {
  const kopecks = toKopecks(raw);
  return kopecks !== null && kopecks > 0 ? kopecks : null;
}

const canImport = (ctx: Ctx) => ctx.actor.role === 'admin' || ctx.actor.role === 'chief_accountant';

/** Предпросмотр: разбор файла и ошибки по строкам; ничего не пишет. */
export async function previewEmployeesImport(ctx: Ctx, input: { fileName: string; bytes: Uint8Array }): Promise<Result<ImportPreview>> {
  if (!canImport(ctx)) return err('FORBIDDEN');
  const fileError = (key: string) => err('VALIDATION', 'errors.validation', { fields: { file: key } });
  if (input.bytes.byteLength > EMPLOYEE_IMPORT_MAX_BYTES) return fileError('payroll.import.tooBig');
  const isXlsx = /\.xlsx$/i.test(input.fileName);
  if (!isXlsx && !/\.csv$/i.test(input.fileName)) return fileError('payroll.import.badFormat');
  const raw = isXlsx ? await readXlsx(input.bytes) : readCsv(input.bytes);
  if (!raw) return fileError('payroll.import.unreadable');
  const data = raw.filter((r) => r.some((c) => c !== ''));
  if (data.length > EMPLOYEE_IMPORT_MAX_ROWS) return fileError('payroll.import.tooManyRows');
  const locs = await withTx((tx) => tx.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.isActive, true)));
  const byName = new Map(locs.map((l) => [l.name.trim().toLowerCase(), l.id]));
  const rows: ImportRow[] = []; const errors: ImportError[] = [];
  data.forEach((r, i) => {
    const row = i + FIRST_DATA_ROW;
    const [fullName, phone, position, employmentRaw, locationName, citizenship, rateKindRaw, rateRaw, hireRaw] = r;
    const bad: ImportError[] = [];
    const add = (column: string, messageKey: string) => bad.push({ row, column, messageKey });
    if (!fullName) add('fullName', 'errors.field.required');
    if (!position) add('position', 'errors.field.required');
    if (phone && !normalizePhone(phone)) add('phone', 'errors.field.invalid');
    const employment = EMPLOYMENT_ALIASES[employmentRaw.toLowerCase()];
    if (!employment) add('employment', 'payroll.import.employment');
    else if (employment === 'unofficial' && isForeignCitizenship(citizenship)) add('employment', 'payroll.err.foreignOfficialOnly');
    const locationId = locationName ? byName.get(locationName.toLowerCase()) : null;
    if (locationName && !locationId) add('location', 'payroll.import.location');
    const rateKind = rateKindRaw ? RATE_ALIASES[rateKindRaw.toLowerCase()] : null;
    if (rateKindRaw && !rateKind) add('rateKind', 'payroll.import.rateKind');
    const rateAmount = rateRaw ? parseRubles(rateRaw) : null;
    if (rateRaw && rateAmount === null) add('rateAmount', 'errors.field.invalid');
    if (rateKind && !rateRaw) add('rateAmount', 'errors.field.required');
    const hireDate = parseDate(hireRaw);
    if (!hireDate) add('hireDate', 'errors.field.invalid');
    if (bad.length > 0) { errors.push(...bad); return; }
    rows.push({ row, fullName, phone, position, employment, locationId: locationId ?? null, locationName, citizenship, rateKind: rateKind ?? null,
      rateAmount, hireDate: hireDate as string });
  });
  return ok({ rows, errors, total: data.length });
}

const commitSchema = z.object({ idempotencyKey: z.uuid('errors.field.invalid'), employerLegalEntityId: z.uuid().nullish(),
  rows: z.array(z.object({ row: z.number().int(), fullName: z.string().min(1), phone: z.string(), position: z.string().min(1), employment: z.enum(['official', 'unofficial']),
    locationId: z.uuid().nullable(), citizenship: z.string(), rateKind: z.enum(RATE_KINDS).nullable(), rateAmount: z.number().int().positive().nullable(), hireDate: z.string() })).min(1).max(EMPLOYEE_IMPORT_MAX_ROWS) });

export type ImportCommit = { created: number; replayed: number; failed: { row: number; messageKey: string }[] };

/**
 * Загрузка проверенных строк. Каждая строка — отдельная «заявка на приём» со своим ключом (из ключа загрузки и номера строки),
 * поэтому повтор не плодит дублей. Учредитель сразу делает карточки действующими; гл. бухгалтер оставляет заявки на подтверждение.
 * Официальным нужен ИП-работодатель — один на файл (`employerLegalEntityId`).
 */
export async function commitEmployeesImport(ctx: Ctx, input: z.input<typeof commitSchema>): Promise<Result<ImportCommit>> {
  if (!canImport(ctx)) return err('FORBIDDEN');
  const parsed = commitSchema.safeParse(input);
  if (!parsed.success) return err('VALIDATION', 'errors.validation', { fields: { rows: 'errors.field.invalid' } });
  const s = parsed.data;
  const out: ImportCommit = { created: 0, replayed: 0, failed: [] };
  for (const r of s.rows) {
    const rate: RateInput | null = r.rateKind && r.rateAmount ? { kind: r.rateKind, amount: r.rateAmount, effectiveFrom: r.hireDate } : null;
    const hire: HireInput = { idempotencyKey: idempotentId('employee-import', ctx.actor.userId, `${s.idempotencyKey}:${r.row}`), fullName: r.fullName, phone: r.phone || null,
      position: r.position, employment: r.employment, locationId: r.locationId, employerLegalEntityId: r.employment === 'official' ? s.employerLegalEntityId ?? null : null,
      citizenship: r.citizenship || null, hireDate: r.hireDate, rate };
    const res = await submitEmployee(ctx, hire);
    if (!res.ok) { out.failed.push({ row: r.row, messageKey: res.error.fields ? Object.values(res.error.fields)[0] : res.error.messageKey }); continue; }
    if (res.replayed) { out.replayed += 1; continue; }
    if (ctx.actor.role === 'admin') await withTx((tx) => approveRequestAsFounder(tx, ctx, res.data.requestId));
    out.created += 1;
  }
  return ok(out);
}

/** Шаблон: строка 1 — шапка, дальше данные. Подписи колонок на экране — из словаря `payroll.import.col.*`. */
export function employeesImportTemplateCsv(): string {
  return `${EMPLOYEE_IMPORT_COLUMNS.join(';')}\n[демо] Иванов Иван;+7 900 000-00-01;Повар;официально;Ресторан 1;РФ;оклад;60000;2026-12-01\n`;
}
