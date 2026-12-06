// Накладная отгрузки покупателю файлом xlsx (решение 20 части A2B, R23): шапка, строки «отгружено · принято», цена и сумма —
// только при `seesMoney` (их режет `getSale`), подписи. Права и данные — те же, что у карточки и печати: одно чтение `getSale`.
import ExcelJS from 'exceljs';
import { translator } from '@/domain/catalog/translate';
import { ok } from '@/domain/platform';
import type { Ctx, Id, Locale, Result } from '@/domain/platform/types';
import { getSale } from './saleView';
import { saleInvoiceColumns, type SaleInvoiceColumn, type SaleLine } from './types';

export type SaleInvoiceFile = { filename: string; mime: string; bytes: Uint8Array };

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Ячейка, начинающаяся с `=`, `+`, `-`, `@`, табуляции или CR, открылась бы в Excel формулой. */
const FORMULA_START = /^[=+\-@\t\r]/;
const safe = (s: string): string => (FORMULA_START.test(s) ? `'${s}` : s);
const rub = (kopecks: number): number => kopecks / 100;
const ddmmyyyy = (ymd: string): string => ymd.split('-').reverse().join('.');
const fill = (template: string, values: Record<string, string | number>): string =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, String(v)), template);

function cellOf(column: SaleInvoiceColumn, line: SaleLine, index: number, unitLabel: (u: string) => string): string | number {
  switch (column) {
    case 'no': return index + 1;
    case 'product': return safe(line.productName);
    case 'unit': return unitLabel(line.unit);
    case 'shipped': return line.shipped;
    case 'accepted': return line.accepted ?? '';
    case 'price': return line.price === null ? '' : rub(line.price);
    case 'sum': return line.sum === null ? '' : rub(line.sum);
  }
}

/** GET /doc/[id]/xlsx: накладная файлом. Чужой документ — FORBIDDEN, не отгрузка покупателю — NOT_FOUND (как у карточки). */
export async function saleInvoiceXlsx(ctx: Ctx, input: { documentId: Id; locale: Locale }): Promise<Result<SaleInvoiceFile>> {
  const res = await getSale(ctx, { documentId: input.documentId });
  if (!res.ok) return res;
  const sale = res.data;
  const t = await translator(input.locale);
  const columns = saleInvoiceColumns(sale.total !== null);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(fill(t('sales.invoice.sheet'), { number: sale.number }));
  ws.addRow([fill(t('sales.invoice.title'), { number: sale.number, date: ddmmyyyy(sale.shippedOn) })]).font = { bold: true };
  ws.addRow([`${t('sales.invoice.sender')}: ${safe(sale.location.name)}`]);
  const inn = sale.customer.inn ? `, ${fill(t('sales.customers.inn'), { inn: sale.customer.inn })}` : '';
  ws.addRow([`${t('sales.invoice.customer')}: ${safe(sale.customer.name)}${inn}`]);
  if (sale.acceptedOn) ws.addRow([`${t('sales.invoice.acceptedOn')}: ${ddmmyyyy(sale.acceptedOn)}`]);
  ws.addRow([]);
  ws.addRow(columns.map((c) => t(`sales.invoice.col.${c}`))).font = { bold: true };
  sale.lines.forEach((line, i) => ws.addRow(columns.map((c) => cellOf(c, line, i, (u) => t(`common.unit.${u}`)))));
  if (sale.total !== null) ws.addRow(columns.map((c, i) => (c === 'sum' ? rub(sale.total!) : i === 0 ? t('sales.invoice.total') : ''))).font = { bold: true };
  ws.addRow([]);
  ws.addRow([`${t('sales.invoice.released')}: ____________`]);
  ws.addRow([`${t('sales.invoice.received')}: ____________`]);
  ws.addRow([`${t('sales.invoice.carrier')}: ${sale.carrierText ? safe(sale.carrierText) : '____________'}`]);
  const buffer = await wb.xlsx.writeBuffer();
  return ok({ filename: `sale-${sale.number}.xlsx`, mime: XLSX_MIME, bytes: new Uint8Array(buffer as ArrayBuffer) });
}
