// Выгрузка отчёта в .xlsx потоком (§12 «Выгрузка в Excel», история 90): те же строки и фильтры, что на экране.
import { PassThrough, Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { locations, products, suppliers, users } from '@/db/schema';
import { getSettings, type Translate, translator } from '@/domain/catalog';
import { err, logger, ok, validationError } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { hasVisibleTotals, prepare, reportIdSchema, visibleColumns } from './engine';
import {
  type ColumnDef, type ColumnType, EXPORT_MAX_ROWS, type FilterDef, type FilterValues, type QueryArgs, type ReportDefinition, type ReportId,
  type ReportQuery, type Row,
} from './types';

const CHUNK = 1000;
const KOPECKS = 100;
const WIDTH = { min: 8, max: 60, date: 19, pad: 2 };
const SHEET_NAME_MAX = 31;
const NUM_FMT: Partial<Record<ColumnType, string>> = { qty: '0.000', money: '#,##0.00', percent: '0.0', datetime: 'dd.mm.yyyy hh:mm:ss', date: 'dd.mm.yyyy' };
const schema = z.object({ reportId: reportIdSchema, filters: z.record(z.string(), z.unknown()).optional().default({}) });

type Page = { rows: Row[]; keys: [string, string][] };
type Job = { def: ReportDefinition; query: ReportQuery; args: QueryArgs; first: Page; t: Translate; tz: string; title: string; filterRows: [string, ExcelJS.CellValue][] };

/** Момент → «настенное» время пояса бизнеса, записанное как UTC: Excel поясов не знает. */
function wallClock(at: Date, timeZone: string): Date {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, Number(p.value)]));
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
}

function cellValue(col: ColumnDef, value: unknown, t: Translate, tz: string): ExcelJS.CellValue {
  if (value === null || value === undefined || value === '') return col.emptyKey ? t(col.emptyKey) : null;
  switch (col.type) {
    case 'number': case 'qty': case 'percent': return Number(value);
    case 'money': return Number(value) / KOPECKS;
    case 'datetime': return wallClock(new Date(String(value)), tz);
    case 'date': return new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
    case 'status': return col.enumKey ? t(`${col.enumKey}.${String(value)}`) : String(value);
    case 'flags': return (Array.isArray(value) ? value : [value]).map((v) => (col.enumKey ? t(`${col.enumKey}.${String(v)}`) : String(v))).join(', ');
    case 'link': return typeof value === 'object' && 'text' in value ? String((value as { text: unknown }).text) : String(value);
    case 'text': return String(value);
  }
}

function widthOf(header: string, values: ExcelJS.CellValue[], type: ColumnType): number {
  const longest = Math.max(header.length, ...values.map((v) => (v instanceof Date ? WIDTH.date : String(v ?? '').length)));
  return Math.min(WIDTH.max, Math.max(WIDTH.min, longest + WIDTH.pad, type === 'datetime' ? WIDTH.date : 0));
}

async function nameOf(type: FilterDef['type'], id: string): Promise<string> {
  const db = getDb();
  const [row] = type === 'location' ? await db.select({ name: locations.name }).from(locations).where(eq(locations.id, id))
    : type === 'product' ? await db.select({ name: products.name }).from(products).where(eq(products.id, id))
      : type === 'supplier' ? await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, id))
        : await db.select({ name: users.fullName }).from(users).where(eq(users.id, id));
  return row?.name ?? id;
}

async function filterText(def: FilterDef, value: unknown, t: Translate): Promise<string> {
  if (def.type === 'flag') return t(`reports.bool.${value === true}`);
  if (value === null || value === undefined) return t('reports.export.all');
  switch (def.type) {
    case 'period': case 'datetimeRange': return `${(value as { from: string }).from} — ${(value as { to: string }).to}`;
    case 'status': case 'docType': return def.enumKey ? t(`${def.enumKey}.${String(value)}`) : String(value);
    case 'text': return String(value);
    default: return nameOf(def.type, String(value));
  }
}

async function describeFilters(ctx: Ctx, def: ReportDefinition, filters: FilterValues, t: Translate, tz: string, title: string) {
  const rows: [string, ExcelJS.CellValue][] = [
    [t('reports.export.report'), title], [t('reports.export.who'), ctx.actor.fullName], [t('reports.export.when'), wallClock(ctx.now, tz)],
  ];
  // Скрытый фильтр (выдача подотчёта) — служебный: в адресе он есть, в шапке файла его не показываем, как и на экране.
  for (const f of def.filters) if (!f.hidden) rows.push([t(f.labelKey), await filterText(f, filters[f.id], t)]);
  return rows;
}

function fileNameOf(title: string, filters: FilterValues, today: string): string {
  const period = filters.period as { from: string; to: string } | null | undefined;
  return period ? `${title}_${period.from}_${period.to}.xlsx` : `${title}_${today}.xlsx`;
}

async function writeWorkbook(out: PassThrough, job: Job): Promise<void> {
  const { def, query, args, t, tz } = job;
  const cols = visibleColumns(def, args.ctx.actor);
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
  const sheet = wb.addWorksheet(job.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, SHEET_NAME_MAX), { views: [{ state: 'frozen', ySplit: 1 }] });
  const toValues = (row: Row) => cols.map((c) => cellValue(c, row[c.id], t, tz));
  const firstValues = job.first.rows.map(toValues);
  sheet.columns = cols.map((c, i) => ({ key: c.id, width: widthOf(t(c.labelKey), firstValues.map((v) => v[i]), c.type) }));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  const header = sheet.addRow(cols.map((c) => t(c.labelKey)));
  header.font = { bold: true };
  header.commit();
  const write = (values: ExcelJS.CellValue[], isTotals = false) => {
    const row = sheet.addRow(values);
    cols.forEach((c, i) => {
      const fmt = NUM_FMT[c.type];
      if (fmt) row.getCell(i + 1).numFmt = fmt;
    });
    if (isTotals) row.font = { bold: true };
    row.commit();
  };
  firstValues.forEach((values) => write(values));
  for (let page = job.first; page.rows.length === CHUNK;) {
    page = await query.page({ ...args, after: page.keys[page.keys.length - 1], limit: CHUNK });
    page.rows.forEach((raw) => write(toValues(raw)));
  }
  if (hasVisibleTotals(def, args.ctx.actor) && query.totals) {
    const totals = await query.totals(args); // те же итоги, что на экране (runReport), а не сумма строк
    write(cols.map((c, i) => (i === 0 ? t('reports.table.totals') : c.totals ? cellValue(c, totals[c.id], t, tz) : null)), true);
  }
  sheet.commit();
  const filtersSheet = wb.addWorksheet(t('reports.export.filtersSheet'));
  filtersSheet.columns = [{ width: 28 }, { width: 40 }];
  for (const [label, value] of job.filterRows) {
    const row = filtersSheet.addRow([label, value]);
    if (value instanceof Date) row.getCell(2).numFmt = NUM_FMT.datetime!;
    row.commit();
  }
  filtersSheet.commit();
  await wb.commit();
}

/** .xlsx потоком: больше 100 000 строк — VALIDATION 'reports.export.too_many_rows' («Слишком много строк — сузьте период»). */
export async function exportReport(ctx: Ctx, input: { reportId: ReportId; filters: Record<string, unknown> }):
  Promise<Result<{ fileName: string; stream: ReadableStream<Uint8Array> }>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const prepared = await prepare(ctx, parsed.data.reportId, parsed.data.filters);
  if (!prepared.ok) return prepared;
  const { def, query, args } = prepared.data;
  if ((await query.count(args)) > EXPORT_MAX_ROWS) return err('VALIDATION', 'reports.export.too_many_rows');
  const [t, settings] = await Promise.all([translator(ctx.actor.locale), getSettings()]);
  const tz = settings.timezone;
  const title = t(def.titleKey);
  const [first, filterRows] = await Promise.all([
    query.page({ ...args, after: null, limit: CHUNK }), describeFilters(ctx, def, args.filters, t, tz, title),
  ]);
  const out = new PassThrough();
  writeWorkbook(out, { def, query, args, first, t, tz, title, filterRows }).catch((error: unknown) => {
    logger.error('reports.export_failed', { reportId: def.id, message: error instanceof Error ? error.message : String(error) });
    out.destroy(error instanceof Error ? error : new Error(String(error)));
  });
  const today = wallClock(ctx.now, tz).toISOString().slice(0, 10);
  return ok({ fileName: fileNameOf(title, args.filters, today), stream: Readable.toWeb(out) as ReadableStream<Uint8Array> });
}
