// Общие части определений отчётов §12: доступ, область, колонки и фильтры. Подписи — namespace `reports`.
import { sql } from 'drizzle-orm';
import type { Actor, Role } from '@/domain/platform/types';
import type { ColumnDef, ColumnType, FilterDef, FilterType, ReportId, ReportScope } from '../types';

/** Отчёты первого круга «только админ»: учредитель и гл. бухгалтер (С23); `users` и `workers` — только учредитель (`founderOnly`). */
export const adminOnly = (actor: Actor) => actor.role === 'admin' || actor.role === 'chief_accountant';
export const founderOnly = (actor: Actor) => actor.role === 'admin';
export const adminOr = (...roles: Role[]) => (actor: Actor) => actor.role === 'admin' || roles.includes(actor.role);
export const onlyRoles = (...roles: Role[]) => (actor: Actor) => roles.includes(actor.role);
export const noScope = (): ReportScope | null => null;
/** Сотрудник с точкой видит только её; админ и закупщик (без точки) — без ограничения точкой. */
export const ownLocationScope = (actor: Actor): ReportScope | null =>
  actor.role === 'admin' || !actor.locationId ? null : { locationId: actor.locationId };
export const authorScope = (actor: Actor): ReportScope | null => (actor.role === 'admin' ? null : { authorUserId: actor.userId });

/** Метка «исправлен» у документа `d`: ревизии после первой; у инвентаризации ревизию 2 пишет завершение — исправление с 3-й (как marks.revised). */
export const REVISED_SQL = sql`d.current_revision > CASE WHEN d.type IN ('inventory', 'sale') THEN 2 ELSE 1 END`;

export const title = (id: ReportId) => `reports.title.${id}`;
export const col = (id: string, type: ColumnType, extra: Partial<ColumnDef> = {}): ColumnDef => ({ id, labelKey: `reports.col.${id}`, type, ...extra });
export const bool = (id: string): ColumnDef => col(id, 'status', { enumKey: 'reports.bool' });
export const qtyCol = (id: string): ColumnDef => col(id, 'qty', { unitColumn: 'unit' });
export const unitCol = (): ColumnDef => col('unit', 'status', { enumKey: 'common.unit' });
export const flagsCol = (): ColumnDef => col('flags', 'flags', { enumKey: 'reports.flag' });
export const filter = (id: string, type: FilterType, extra: Partial<FilterDef> = {}): FilterDef => ({ id, labelKey: `reports.filter.${id}`, type, ...extra });

export const PERIOD = filter('period', 'period');
/** «Точка» — по умолчанию все (история 20). */
export const LOCATION = filter('location', 'location', { default: null });
export const PRODUCT = filter('product', 'product');
export const SUPPLIER = filter('supplier', 'supplier');
export const PERSON = filter('person', 'person');
export const SEARCH = filter('search', 'text');
export const REVIEW = filter('review', 'flag');
export const statusFilter = (options: readonly string[], enumKey: string) => filter('status', 'status', { options, enumKey });
