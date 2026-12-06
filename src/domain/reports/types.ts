// Типы модуля reports («Границы» → reports). Только типы и константы: безопасно для браузера.
import type { Actor, Ctx, Id } from '@/domain/platform/types';

export type ColumnType = 'text' | 'number' | 'qty' | 'money' | 'percent' | 'datetime' | 'date' | 'status' | 'link' | 'flags';
/**
 * enumKey — префикс перевода значения (status, flags): `${enumKey}.${value}`; boolean идёт как 'true' / 'false'.
 * emptyKey — подпись пустого значения («пусто — закупщик»). Значение link — `{ text, href }`.
 */
export type ColumnDef = { id: string; labelKey: string; type: ColumnType; unitColumn?: string; totals?: boolean;
  enumKey?: string; emptyKey?: string;
  /** Для type 'money': 'goods' (по умолчанию) — цены товара, режутся `seesMoney`; 'finance' — деньги второго круга, колонку режет только `access` и область отчёта. */
  moneyKind?: 'goods' | 'finance';
  /** datetime с секундами (журнал, §3): `04.12.2026 11:40:27`. */
  seconds?: boolean;
  /** text-идентификатор на экране коротким кодом «…7F3A» (U.3.7, строка 36); выгрузка пишет полное значение. */
  shortCode?: boolean };
export type FilterType = 'period' | 'location' | 'product' | 'supplier' | 'person' | 'status' | 'docType' | 'flag' | 'text' | 'datetimeRange';
/**
 * options — значения фильтра status / docType (подписи — `${enumKey}.${value}`). hidden — фильтр из ссылки («Закупки по выдаче»):
 * лист фильтров, поиск и чипы его не показывают, адрес хранит.
 */
export type FilterDef = { id: string; labelKey: string; type: FilterType; required?: boolean; default?: unknown;
  options?: readonly string[]; enumKey?: string; hidden?: boolean };

export const REPORT_IDS = [
  'journal', 'balances', 'received', 'pluses_minuses', 'purchases', 'price_history', 'purchasers', 'receipts', 'discrepancies',
  'transfers', 'requests', 'write_offs_returns', 'issues_output', 'inventories', 'alerts', 'suggestions', 'users', 'workers',
  'locations', 'products', 'suppliers', 'min_stock', 'my_history', 'my_purchases', 'my_requests',
  // второй круг (M.3.11 и С10): деньги и зарплата; определение с query строит таск-владелец
  'daily_reports', 'cash_book', 'cash_transfers', 'point_cash', 'money_flow', 'pnl', 'incomes', 'expenses', 'rent',
  'supplier_debts', 'inter_entity_debts', 'payment_requests', 'advances', 'bank_lines', 'card_reconciliation',
  'founder_payouts', 'cash_discrepancies', 'payroll_fot', 'payroll_payouts', 'official_pay_register', 'employee_debts',
  'locations_compare', 'location_daily', 'supplier_receipts',
  // третий круг: разделка мясного цеха (R06) — SQL у модуля production
  'cutting',
  // третий круг: «Производство» — строка на цех (R11) — SQL у модуля production
  'production',
  // третий круг: ревизии Маркета (R16)
  'market_revisions',
  // третий круг: отчёт за период (R40)
  'period_summary',
  // третий круг: налоги и взносы с ФОТ (R52)
  'payroll_taxes',
  // третий круг: «Нам должны» — долг покупателей (R21)
  'customer_debts',
] as const;
export type ReportId = (typeof REPORT_IDS)[number];

/** Группы «Руководителям» (С9, U-20, M-92): `ReportDefinition.group` и порядок групп на экране. */
export const REPORT_GROUPS = ['money', 'debts', 'payroll', 'goods', 'purchasing', 'control'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

/**
 * Область отчёта. locationId — одна точка (`ownLocationScope`, экран `/l`); locationIds — несколько (менеджер кассы);
 * legalEntityIds — ИП бухгалтера по ИП; authorUserId — своё (закупщик). Денежные отчёты берут область из `moneyScope`:
 * `ownLocationScope` для новых ролей не годится — у них нет locationId, и он вернул бы «без ограничения».
 */
export type ReportScope = { locationId?: Id; authorUserId?: Id; locationIds?: readonly Id[]; legalEntityIds?: readonly Id[] };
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
export type ReportDefinition = { id: ReportId; titleKey: string; group?: ReportGroup; columns: ColumnDef[]; filters: FilterDef[];
  access: (actor: Actor) => boolean; scope: (actor: Actor) => ReportScope | null; query?: ReportQuery; listed?: (actor: Actor) => boolean;
  /** Кнопки «Прошлая неделя» / «Прошлый месяц» над таблицей (R44); у прочих отчётов не ставится. */
  periodPresets?: true };

export type ReportPage = { columns: ColumnDef[]; rows: Row[]; totals: Row | null; nextCursor: string | null };
/** Что видит экран о доступном отчёте: без функций, можно передать в браузер. */
export type ReportMeta = { id: ReportId; titleKey: string; columns: ColumnDef[]; filters: FilterDef[]; periodPresets?: true };

export type Badges = { notifications: number; openAlerts: number; tasks: number; explanations: number;
  awaitingReceipt: number; toPick: number; newSuggestions: number };

export const PAGE_SIZE = 50;
export const PAGE_MAX = 200;
export const EXPORT_MAX_ROWS = 100_000;
