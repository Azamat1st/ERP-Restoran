// «Передачи наличных» (M.3.11): снятие, сдача, пересчёт — насчитано, книга, разница, недостача; управляющий и менеджер кассы — по своим точкам.
import { sql } from 'drizzle-orm';
import { num, where } from '../queries/sql';
import { col, filter, PERIOD, title } from './common';
import { locationConditions } from './locationScope';
import { moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

export const cash_transfers: ReportDefinition = {
  id: 'cash_transfers', titleKey: title('cash_transfers'), group: 'money',
  access: (actor) => ['admin', 'chief_accountant', 'point_manager', 'cash_manager'].includes(actor.role), scope: moneyReportScope,
  columns: [col('businessDate', 'text'), col('number', 'text'), col('kind', 'status', { enumKey: 'reports.transferKind' }), col('location', 'text', { emptyKey: 'reports.noLocation' }),
    col('counted', 'money', { moneyKind: 'finance' }), col('book', 'money', { moneyKind: 'finance' }), col('diff', 'money', { moneyKind: 'finance', totals: true }),
    col('shortage', 'money', { moneyKind: 'finance', totals: true })],
  filters: [PERIOD, filter('kind', 'status', { options: ['pickup', 'handover', 'recount'], enumKey: 'reports.transferKind' })],
  query: moneyQuery((args, tz) => {
    const period = args.filters.period as { from?: string | null; to?: string | null } | null;
    const day = sql`coalesce(d.business_date, (d.created_at AT TIME ZONE ${tz})::date)`;
    return sql`SELECT t.id::text AS row_id, (to_char(${day}, 'YYYYMMDD') || lpad(d.number::text, 9, '0')) AS sort_key, ${day}::text AS business_date, d.number::text AS number, t.kind,
        l.name AS location, t.counted_by_sender::float8 AS counted, t.expected_book::float8 AS book, coalesce(t.diff, 0)::float8 AS diff, coalesce(t.shortage_amount, 0)::float8 AS shortage
      FROM cash_transfers t JOIN money_docs d ON d.id = t.money_doc_id LEFT JOIN locations l ON l.id = d.location_id
      ${where([...locationConditions(args, sql`d.location_id`), period?.from && sql`${day} >= ${period.from}::date`, period?.to && sql`${day} <= ${period.to}::date`,
        typeof args.filters.kind === 'string' && args.filters.kind && sql`t.kind = ${args.filters.kind}`])}`;
  }, (r) => ({ id: r.row_id, businessDate: r.business_date, number: r.number, kind: r.kind, location: r.location ?? null, counted: num(r.counted), book: num(r.book),
    diff: num(r.diff), shortage: num(r.shortage) }), ['diff', 'shortage']),
};
