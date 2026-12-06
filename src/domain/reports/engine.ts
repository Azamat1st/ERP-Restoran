// Движок отчётов: проверка входа, доступ, область сервера, фильтры, страница с курсором, итоги (§12, §17).
import { z } from 'zod';
import { getSettings } from '@/domain/catalog/settings';
import { seesMoney } from '@/domain/ledger/access';
import { err, ok, validationError } from '@/domain/platform';
import type { Actor, Ctx, Result } from '@/domain/platform/types';
import { REPORTS } from './registry';
import {
  type ColumnDef, type FilterDef, type FilterValues, PAGE_MAX, PAGE_SIZE, type QueryArgs, REPORT_IDS, type ReportDefinition, type ReportId, type ReportMeta,
  type ReportPage, type ReportQuery, type Row,
} from './types';
import { intervalBounds, isZonedDateTime } from './zonedTime';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TEXT_MAX = 100;
const uuidSchema = z.uuid();

export const reportIdSchema = z.enum(REPORT_IDS);
const filtersSchema = z.record(z.string(), z.unknown()).optional().default({});
const runSchema = z.object({
  reportId: reportIdSchema,
  filters: filtersSchema,
  page: z.object({ cursor: z.string().max(500).nullable().optional(), limit: z.number().int().min(1).max(PAGE_MAX).optional() }).optional(),
});

type Prepared = { def: ReportDefinition; query: ReportQuery; args: QueryArgs };
type FilterResult = { ok: true; value: unknown } | { ok: false; messageKey: string };

const bad = (messageKey = 'errors.field.invalid'): FilterResult => ({ ok: false, messageKey });
const good = (value: unknown): FilterResult => ({ ok: true, value });
const isBlank = (v: unknown) => v === undefined || v === null || v === '' || v === 'all';

function parseRange(raw: unknown, isValid: (s: string) => boolean, isOrdered: (from: string, to: string) => boolean): FilterResult {
  if (!raw || typeof raw !== 'object') return bad();
  const { from, to } = raw as { from?: unknown; to?: unknown };
  if (typeof from !== 'string' || typeof to !== 'string' || !isValid(from) || !isValid(to) || !isOrdered(from, to)) return bad();
  return good({ from, to });
}

/** «с» не позже «по» — по моментам в поясе бизнеса, какого бы вида ни были концы (со смещением или без, до минуты или секунды). */
function isOrderedInterval(from: string, to: string, timeZone: string): boolean {
  const b = intervalBounds({ from, to }, timeZone);
  return b !== null && (b.toExclusive ? b.from < b.to : b.from <= b.to);
}

/** Значение одного фильтра по его типу; пустое — null (у «Точки» это «Все точки»). */
function parseFilter(def: FilterDef, raw: unknown, timeZone: string): FilterResult {
  if (isBlank(raw)) {
    if (def.required) return bad('errors.field.required');
    return good(def.type === 'flag' ? false : (def.default ?? null));
  }
  switch (def.type) {
    case 'location': case 'product': case 'supplier': case 'person':
      return uuidSchema.safeParse(raw).success ? good(raw) : bad();
    case 'period':
      return parseRange(raw, (s) => LOCAL_DATE.test(s) && !Number.isNaN(Date.parse(s)), (from, to) => from <= to);
    case 'datetimeRange':
      return parseRange(raw, isZonedDateTime, (from, to) => isOrderedInterval(from, to, timeZone));
    case 'flag':
      return good(raw === true || raw === '1' || raw === 'true');
    case 'status': case 'docType':
      if (typeof raw !== 'string' || (def.options && !def.options.includes(raw))) return bad();
      return good(raw);
    case 'text':
      return typeof raw === 'string' && raw.length <= TEXT_MAX ? good(raw.trim() || null) : bad();
  }
}

function parseFilters(defs: FilterDef[], raw: Record<string, unknown>, timeZone: string): Result<FilterValues> {
  const values: FilterValues = {};
  const fields: Record<string, string> = {};
  for (const def of defs) {
    const parsed = parseFilter(def, raw[def.id], timeZone);
    if (parsed.ok) values[def.id] = parsed.value;
    else fields[def.id] = parsed.messageKey;
  }
  return Object.keys(fields).length > 0 ? err('VALIDATION', 'errors.validation', { fields }) : ok(values);
}

/** Отчёт, доступ и фильтры; область сервера перекрывает фильтр «Точка» — сотрудник не увидит чужую точку. */
export async function prepare(ctx: Ctx, reportId: ReportId, rawFilters: Record<string, unknown>): Promise<Result<Prepared>> {
  const def = REPORTS[reportId];
  if (!def.query) return err('NOT_FOUND');
  if (!def.access(ctx.actor)) return err('FORBIDDEN');
  // Пояс бизнеса нужен только интервалу «с — по» (§3): у остальных отчётов лишнего запроса настроек нет.
  const timeZone = def.filters.some((f) => f.type === 'datetimeRange') ? (await getSettings()).timezone : 'UTC';
  const filters = parseFilters(def.filters, rawFilters, timeZone);
  if (!filters.ok) return filters;
  const scope = def.scope(ctx.actor);
  const scoped = scope?.locationId ? { ...filters.data, location: scope.locationId } : filters.data;
  return ok({ def, query: def.query, args: { ctx, filters: scoped, scope } });
}

const encodeCursor = (key: [string, string]) => Buffer.from(JSON.stringify(key)).toString('base64url');
function decodeCursor(cursor: string | null | undefined): [string, string] | null | 'invalid' {
  if (!cursor) return null;
  try {
    const key: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return Array.isArray(key) && key.length === 2 && key.every((part) => typeof part === 'string') ? (key as [string, string]) : 'invalid';
  } catch {
    return 'invalid'; // SyntaxError — курсор подделан или обрезан
  }
}

/** D07 (§9, §12): колонки money видят только роли с деньгами — на экране, в метаданных и в выгрузке; значения вырезаются тоже. */
export const visibleColumns = (def: ReportDefinition, actor: Actor): ColumnDef[] =>
  (seesMoney(actor) ? def.columns : def.columns.filter((c) => !isGoodsMoney(c)));
/** Деньги товара (по умолчанию) режет `seesMoney`; `moneyKind: 'finance'` — нет: доступ решают `access` и область отчёта (M.3.8). */
const isGoodsMoney = (c: ColumnDef) => c.type === 'money' && c.moneyKind !== 'finance';
/** Итоги считаются и пишутся, только если среди видимых колонок есть колонка с итогами (у роли без денег их часто нет). */
export const hasVisibleTotals = (def: ReportDefinition, actor: Actor) => visibleColumns(def, actor).some((c) => c.totals);
function withoutHidden(row: Row, def: ReportDefinition, actor: Actor): Row {
  if (seesMoney(actor)) return row;
  const hidden = new Set(def.columns.filter(isGoodsMoney).map((c) => c.id));
  return Object.fromEntries(Object.entries(row).filter(([id]) => !hidden.has(id)));
}

/** Страница отчёта: 50 строк (limit ≤ 200), курсор — ключ сортировки последней строки и её id. */
export async function runReport(ctx: Ctx, input: { reportId: ReportId; filters: Record<string, unknown>; page?: { cursor?: string | null; limit?: number } }):
  Promise<Result<ReportPage>> {
  const parsed = runSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const prepared = await prepare(ctx, parsed.data.reportId, parsed.data.filters);
  if (!prepared.ok) return prepared;
  const { def, query, args } = prepared.data;
  const after = decodeCursor(parsed.data.page?.cursor);
  if (after === 'invalid') return err('VALIDATION', 'errors.validation', { fields: { cursor: 'errors.field.invalid' } });
  const limit = parsed.data.page?.limit ?? PAGE_SIZE;
  const { rows, keys } = await query.page({ ...args, after, limit: limit + 1 });
  const nextCursor = rows.length > limit ? encodeCursor(keys[limit - 1]) : null;
  const totals = hasVisibleTotals(def, ctx.actor) && query.totals ? await query.totals(args) : null;
  const actor = ctx.actor;
  return ok({ columns: visibleColumns(def, actor), rows: rows.slice(0, limit).map((r) => withoutHidden(r, def, actor)),
    totals: totals && withoutHidden(totals, def, actor), nextCursor });
}

export const metaOf = (def: ReportDefinition, actor: Actor): ReportMeta =>
  ({ id: def.id, titleKey: def.titleKey, columns: visibleColumns(def, actor), filters: def.filters, ...(def.periodPresets ? { periodPresets: true as const } : {}) });

/** Отчёты, которые видит пользователь: с запросом и с доступом (список /a/reports). */
export function listReports(ctx: Ctx): ReportMeta[] {
  return Object.values(REPORTS).filter((def) => def.query && def.access(ctx.actor) && (def.listed?.(ctx.actor) ?? true)).map((def) => metaOf(def, ctx.actor));
}

/** Колонки и фильтры для DataTable; без запроса — NOT_FOUND, без доступа — FORBIDDEN. */
export function getReportMeta(ctx: Ctx, input: { reportId: ReportId }): Result<ReportMeta> {
  const id = reportIdSchema.safeParse(input.reportId);
  if (!id.success) return err('NOT_FOUND');
  const def = REPORTS[id.data];
  if (!def.query) return err('NOT_FOUND');
  return def.access(ctx.actor) ? ok(metaOf(def, ctx.actor)) : err('FORBIDDEN');
}
