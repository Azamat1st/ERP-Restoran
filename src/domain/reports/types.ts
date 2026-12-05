// Типы модуля reports («Границы» → reports). Только типы и константы: безопасно для браузера.
import type { Actor, Ctx, Id } from '@/domain/platform/types';

export type ColumnType = 'text' | 'number' | 'qty' | 'money' | 'percent' | 'datetime' | 'date' | 'status' | 'link' | 'flags';
/**
 * enumKey — префикс перевода значения (status, flags): `${enumKey}.${value}`; boolean идёт как 'true' / 'false'.
 * emptyKey — подпись пустого значения («пусто — закупщик»). Значение link — `{ text, href }`.
 */
export type ColumnDef = { id: string; labelKey: string; type: ColumnType; unitColumn?: string; totals?: boolean;
  enumKey?: string; emptyKey?: string;
  /** datetime с секундами (журнал, §3): `04.12.2026 11:40:27`. */
  seconds?: boolean };
export type FilterType = 'period' | 'location' | 'product' | 'supplier' | 'person' | 'status' | 'docType' | 'flag' | 'text' | 'datetimeRange';
/** options — значения фильтра status / docType (подписи — `${enumKey}.${value}`). */
export type FilterDef = { id: string; labelKey: string; type: FilterType; required?: boolean; default?: unknown;
  options?: readonly string[]; enumKey?: string };

export const REPORT_IDS = [
  'journal', 'balances', 'received', 'pluses_minuses', 'purchases', 'price_history', 'purchasers', 'receipts', 'discrepancies',
  'transfers', 'requests', 'write_offs_returns', 'issues_output', 'inventories', 'alerts', 'suggestions', 'users', 'workers',
  'locations', 'products', 'suppliers', 'min_stock', 'my_history', 'my_purchases', 'my_requests',
] as const;
export type ReportId = (typeof REPORT_IDS)[number];

export type ReportScope = { locationId?: Id; authorUserId?: Id };
export type Row = Record<string, unknown>;
/** Значения фильтров после проверки: id фильтра → значение (period — { from, to }, flag — boolean). */
export type FilterValues = Record<string, unknown>;

export type QueryArgs = { ctx: Ctx; filters: FilterValues; scope: ReportScope | null };
/**
 * Запрос отчёта — заполняет таск-владелец данных. page: ключ сортировки строки (время или название) + id — курсор;
 * count — для отказа выгрузки больше 100 000; totals — если у отчёта есть колонки с totals.
 */
export type ReportQuery = {
  page(args: QueryArgs & { after: [string, string] | null; limit: number }): Promise<{ rows: Row[]; keys: [string, string][] }>;
  count(args: QueryArgs): Promise<number>;
  totals?(args: QueryArgs): Promise<Row>;
};

/** listed — показывать ли отчёт в списке /a/reports (по умолчанию да); доступ решает access, список его не сужает. */
export type ReportDefinition = { id: ReportId; titleKey: string; columns: ColumnDef[]; filters: FilterDef[];
  access: (actor: Actor) => boolean; scope: (actor: Actor) => ReportScope | null; query?: ReportQuery; listed?: (actor: Actor) => boolean };

export type ReportPage = { columns: ColumnDef[]; rows: Row[]; totals: Row | null; nextCursor: string | null };
/** Что видит экран о доступном отчёте: без функций, можно передать в браузер. */
export type ReportMeta = { id: ReportId; titleKey: string; columns: ColumnDef[]; filters: FilterDef[] };

export type Badges = { notifications: number; openAlerts: number; tasks: number; explanations: number;
  awaitingReceipt: number; toPick: number; newSuggestions: number };

export const PAGE_SIZE = 50;
export const PAGE_MAX = 200;
export const EXPORT_MAX_ROWS = 100_000;
