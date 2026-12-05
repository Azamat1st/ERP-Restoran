// Область товарных отчётов точки (U-46): управляющий и приёмщик — своя точка, учредитель и гл. бухгалтер — любая.
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '@/domain/platform/types';
import type { QueryArgs, ReportScope } from '../types';
import { adminOr, ownLocationScope } from './common';
import { str } from '../queries/sql';

export const pointReportAccess = adminOr('chief_accountant', 'point_manager', 'cex_receiver', 'warehouse_receiver');

/** Сотрудник точки без точки не видит ничего (не «всё»): пустая область. */
export const pointReportScope = (actor: Actor): ReportScope | null =>
  actor.role !== 'admin' && actor.role !== 'chief_accountant' && !actor.locationId ? { locationIds: [] } : ownLocationScope(actor);

/** Условия точки: область сервера И фильтр «Точка»; чужая точка в фильтре даёт пустой отчёт, а не чужие строки. */
export function locationConditions({ filters: f, scope }: QueryArgs, column: SQL): SQL[] {
  const conditions: SQL[] = [];
  if (scope?.locationId) conditions.push(sql`${column} = ${scope.locationId}::uuid`);
  if (scope?.locationIds) conditions.push(scope.locationIds.length > 0 ? sql`${column} IN (${sql.join(scope.locationIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`FALSE`);
  const picked = str(f.location);
  if (picked) conditions.push(sql`${column} = ${picked}::uuid`);
  return conditions;
}
