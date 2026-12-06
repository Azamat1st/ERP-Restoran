// Выгрузка ведомости (CSV / xlsx) и расчётный листок: те же строки и то же урезание по роли, что и на экране.
import ExcelJS from 'exceljs';
import type { Translate } from '@/domain/catalog/translate';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { err, ok } from '@/domain/platform';
import { getPayrollScreen, type ScreenInput } from './screen';
import type { SheetRow } from './types';

export type ExportFormat = 'csv' | 'xlsx';
type Column = { key: string; labelKey: string; value: (r: SheetRow, nameOf: (id: Id | null) => string) => string | number };
const rub = (kop: number): number => kop / 100;

/** Колонки по виду: чего роль видеть не должна, в выгрузке нет совсем. */
function columnsFor(view: SheetRow['view']): Column[] {
  const common: Column[] = [
    { key: 'employee', labelKey: 'payroll.sheet.col.employee', value: (r) => r.fullName },
    { key: 'position', labelKey: 'payroll.sheet.col.position', value: (r) => r.position },
    { key: 'point', labelKey: 'payroll.sheet.col.point', value: (r, n) => n(r.locationId) },
    { key: 'worked', labelKey: 'payroll.sheet.col.worked', value: (r) => `${r.workedDays}/${r.normDays}` },
  ];
  const num = (key: string, pick: (r: SheetRow) => number | undefined): Column =>
    ({ key, labelKey: `payroll.sheet.col.${key}`, value: (r) => rub(pick(r) ?? 0) });
  if (view === 'full') {
    return [...common, num('accrued', (r) => (r.view === 'full' ? r.accrued : 0)), num('advances', (r) => (r.view === 'full' ? r.advances : 0)),
      num('card', (r) => (r.view === 'full' ? r.cardPlanned : 0)), num('cash', (r) => (r.view === 'full' ? r.cashPart : 0)),
      num('paid', (r) => (r.view === 'full' ? r.paid : 0)), num('debtStart', (r) => (r.view === 'full' ? r.debtStart : 0)),
      num('offset', (r) => (r.view === 'full' ? r.offset : 0)), num('carry', (r) => (r.view === 'full' ? r.carry : 0)), num('toPay', (r) => (r.view === 'full' ? r.toPay : 0))];
  }
  if (view === 'official') {
    return [...common.filter((c) => c.key !== 'position'), num('card', (r) => (r.view === 'official' ? r.cardPlanned : 0)), num('cardPaid', (r) => (r.view === 'official' ? r.cardPaid : 0)),
      num('advancesCard', (r) => (r.view === 'official' ? r.advancesCard : 0))];
  }
  return [...common, num('advances', (r) => (r.view === 'to_pay' ? r.advances : 0)), num('debtStart', (r) => (r.view === 'to_pay' ? r.debtStart : 0)),
    num('carry', (r) => (r.view === 'to_pay' ? r.carry : 0)), num('toPay', (r) => (r.view === 'to_pay' ? r.toPay : 0))];
}

/** Ячейка, начинающаяся с `=`, `+`, `-`, `@`, табуляции или CR, открылась бы в Excel формулой: ставим `'` (числа — не текст, их не трогаем). */
const FORMULA_START = /^[=+\-@\t\r]/;
export const neutralizeFormula = (s: string): string => (FORMULA_START.test(s) ? `'${s}` : s);
const csvCell = (v: string | number): string => {
  const s = typeof v === 'number' ? v.toFixed(2) : neutralizeFormula(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export type PayrollExport = { filename: string; mime: string; bytes: Uint8Array };

/** Ведомость за месяц файлом. Колонки и итоги — проекция роли; открытие пишется в `view_log` так же, как открытие экрана. */
export async function exportPayrollSheet(ctx: Ctx, args: Pick<ScreenInput, 'place' | 'filter' | 'search' | 'ip' | 'employment'> & { month: string; format: ExportFormat; t: Translate; locationNames: ReadonlyMap<Id, string> }): Promise<Result<PayrollExport>> {
  const screen = await getPayrollScreen(ctx, { month: args.month, place: args.place, filter: args.filter, search: args.search, ip: args.ip, employment: args.employment });
  if (!screen.ok) return screen;
  const cols = columnsFor(screen.data.view);
  const nameOf = (id: Id | null): string => (id ? args.locationNames.get(id) ?? '' : args.t('payroll.sheet.office'));
  const head = cols.map((c) => args.t(c.labelKey));
  const body = screen.data.rows.map((r) => cols.map((c) => c.value(r, nameOf)));
  const base = `payroll-${args.month}`;
  if (args.format === 'csv') {
    const text = [head, ...body].map((line) => line.map(csvCell).join(';')).join('\r\n');
    return ok({ filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', bytes: new TextEncoder().encode(`﻿${text}`) });
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(args.month);
  ws.addRow(head).font = { bold: true };
  for (const line of body) ws.addRow(line.map((v) => (typeof v === 'string' ? neutralizeFormula(v) : v)));
  const buffer = await wb.xlsx.writeBuffer();
  return ok({ filename: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: new Uint8Array(buffer as ArrayBuffer) });
}

/** Расчётный листок сотрудника: только полный вид (учредитель, гл. бухгалтер). */
export async function getPayslip(ctx: Ctx, args: { employeeId: Id; month: string }): Promise<Result<Extract<SheetRow, { view: 'full' }>>> {
  const screen = await getPayrollScreen(ctx, { month: args.month });
  if (!screen.ok) return screen;
  const row = screen.data.rows.find((r) => r.employeeId === args.employeeId);
  if (!row || row.view !== 'full') return err('NOT_FOUND');
  return ok(row);
}
