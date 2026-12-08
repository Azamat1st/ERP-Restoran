// «Кассовая книга» (M.3.11): движения наличных мест — касса точки, менеджера, главная; управляющий — только своя точка,
// менеджер кассы — только своя касса (`cashBookPlaceSql`: книгу кассы точки он до снятия не видит).
import { sql } from 'drizzle-orm';
import { cashBookPlaceSql } from '@/domain/cash/sql';
import { MONEY_FLOWS } from '@/domain/money/types';
import { num, str, where } from '../queries/sql';
import { col, filter, PERIOD, title } from './common';
import { locationConditions } from './locationScope';
import { moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

const CASH_KINDS = ['point_till', 'manager_cash', 'main_cash'] as const;

export const cash_book: ReportDefinition = {
  id: 'cash_book', titleKey: title('cash_book'), group: 'money', access: (actor) => ['admin', 'chief_accountant', 'point_manager', 'cash_manager'].includes(actor.role),
  scope: (actor) => (actor.role === 'point_manager' && actor.locationId ? { locationId: actor.locationId }
    : actor.role === 'cash_manager' ? { authorUserId: actor.userId } : moneyReportScope(actor)),
  columns: [col('businessDate', 'text', { emptyKey: 'reports.noNumber' }), col('location', 'text', { emptyKey: 'reports.noNumber' }),
    col('place', 'status', { enumKey: 'reports.placeKind' }), col('flow', 'status', { enumKey: 'reports.moneyFlow' }),
    col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [PERIOD, filter('location', 'location', { default: null }), filter('place', 'status', { options: CASH_KINDS, enumKey: 'reports.placeKind' }),
    filter('flow', 'status', { options: MONEY_FLOWS, enumKey: 'reports.moneyFlow' })],
  query: moneyQuery((args) => {
    const period = args.filters.period as { from?: string | null; to?: string | null } | null;
    const place = str(args.filters.place);
    const flow = str(args.filters.flow);
    return sql`SELECT m.id::text AS row_id, (to_char(m.at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') || lpad(m.id::text, 18, '0')) AS sort_key,
        m.business_date::text AS business_date, l.name AS location, mp.kind AS place, m.flow, m.amount_delta::float8 AS amount
      FROM money_movements m JOIN money_places mp ON mp.id = m.place_id LEFT JOIN locations l ON l.id = coalesce(m.location_id, mp.location_id)
      ${where([sql`mp.kind IN ('point_till', 'manager_cash', 'main_cash')`, cashBookPlaceSql(args.ctx.actor, 'mp'),
        ...locationConditions(args, sql`coalesce(m.location_id, mp.location_id)`),
        place && sql`mp.kind = ${place}`, flow && sql`m.flow = ${flow}`,
        period?.from && sql`m.business_date >= ${period.from}::date`, period?.to && sql`m.business_date <= ${period.to}::date`])}`;
  }, (r) => ({ id: r.row_id, businessDate: r.business_date ?? null, location: r.location ?? null, place: r.place, flow: r.flow, amount: num(r.amount) }), ['amount']),
};
