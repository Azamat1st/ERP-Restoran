// «Расхождения кассы» (M.3.11): смены, где пересчёт закрытия разошёлся с книгой; недостача и решение по ней. Управляющий — своя точка.
import { sql } from 'drizzle-orm';
import { num, where } from '../queries/sql';
import { col, filter, PERIOD, title } from './common';
import { locationConditions } from './locationScope';
import { moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

export const cash_discrepancies: ReportDefinition = {
  id: 'cash_discrepancies', titleKey: title('cash_discrepancies'), group: 'money', access: (actor) => ['admin', 'chief_accountant', 'point_manager'].includes(actor.role), scope: moneyReportScope,
  columns: [col('businessDate', 'text'), col('location', 'text'), col('shift', 'status', { enumKey: 'reports.shiftKind' }), col('diff', 'money', { moneyKind: 'finance', totals: true }),
    col('decision', 'status', { enumKey: 'reports.shortageStatus', emptyKey: 'reports.noNumber' }), col('comment', 'text', { emptyKey: 'reports.noNumber' })],
  filters: [PERIOD, filter('location', 'location', { default: null })],
  query: moneyQuery((args) => {
    const period = args.filters.period as { from?: string | null; to?: string | null } | null;
    return sql`SELECT s.id::text AS row_id, (r.business_date::text || s.kind || s.id::text) AS sort_key, r.business_date::text AS business_date, l.name AS location, s.kind,
        s.diff::float8 AS diff, sh.status AS decision, s.diff_comment
      FROM shifts s JOIN daily_reports r ON r.id = s.report_id JOIN locations l ON l.id = r.location_id LEFT JOIN cash_shortages sh ON sh.shift_id = s.id
      ${where([sql`s.status = 'submitted' AND coalesce(s.diff, 0) <> 0`, ...locationConditions(args, sql`r.location_id`),
        period?.from && sql`r.business_date >= ${period.from}::date`, period?.to && sql`r.business_date <= ${period.to}::date`])}`;
  }, (r) => ({ id: r.row_id, businessDate: r.business_date, location: r.location, shift: r.kind, diff: num(r.diff), decision: r.decision ?? null, comment: r.diff_comment ?? '' }), ['diff']),
};
