// «Журнал отчётов» (M-25, G12): архив ежедневных отчётов точек — статус, кто и когда сдал, касса, правка. Управляющий видит только свою точку.
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { revenueSql } from '@/domain/cash/sql';
import { REPORT_STATUSES } from '@/domain/cash/types';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { adminOr, bool, col, filter, LOCATION, PERIOD, title } from './common';
import { locationConditions } from './locationScope';
import { moneyReportScope } from './moneyPending';

type Period = { from?: string | null; to?: string | null };
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});
const STATUS = filter('status', 'status', { options: [...REPORT_STATUSES], enumKey: 'cash.card.status' });

/** Касса — сумма пересчётов закрытия сданных смен; черновик («ждёт отправки») и нерабочие смены её не имеют. */
function base(args: QueryArgs): SQL {
  const { from, to } = periodOf(args.filters.period);
  return sql`SELECT dr.id::text AS row_id, (dr.business_date::text || ':' || l.name) AS sort_key, l.name AS location, dr.business_date::text AS date, dr.status AS status,
      dr.submitted_at AS submitted_at, sb.full_name AS submitted_by, cl.closing AS closing, dr.checked_at AS checked_at, rv.revenue AS revenue,
      EXISTS (SELECT 1 FROM daily_report_events ev WHERE ev.report_id = dr.id AND ev.kind = 'revised') AS revised
    FROM daily_reports dr JOIN locations l ON l.id = dr.location_id
    LEFT JOIN LATERAL (SELECT u.full_name FROM shifts s JOIN users u ON u.id = s.submitted_by WHERE s.report_id = dr.id AND s.submitted_at IS NOT NULL ORDER BY s.submitted_at DESC LIMIT 1) sb ON true
    LEFT JOIN LATERAL (SELECT sum(s.closing_count)::float8 AS closing FROM shifts s WHERE s.report_id = dr.id AND s.status = 'submitted') cl ON true
    LEFT JOIN LATERAL (SELECT r.revenue FROM ${revenueSql('r')} WHERE r.location_id = dr.location_id AND r.business_date = dr.business_date) rv ON true
    ${where([...locationConditions(args, sql`dr.location_id`), str(args.filters.status) && sql`dr.status = ${str(args.filters.status)}`, str(from) && sql`dr.business_date >= ${from}::date`,
      str(to) && sql`dr.business_date <= ${to}::date`])}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, location: r.location, date: r.date, status: r.status, submittedAt: r.submitted_at ?? null, submittedBy: r.submitted_by ?? null,
  closing: r.closing === null ? null : num(r.closing), checkedAt: r.checked_at ?? null, revenue: r.revenue === null ? null : num(r.revenue), revised: Boolean(r.revised) });

export const daily_reports: ReportDefinition = {
  id: 'daily_reports', titleKey: title('daily_reports'), group: 'money', access: adminOr('chief_accountant', 'point_manager'), scope: moneyReportScope,
  columns: [col('location', 'text'), col('date', 'date'), col('status', 'status', { enumKey: 'cash.card.status' }), col('submittedAt', 'datetime'), col('submittedBy', 'text'),
    col('revenue', 'money', { moneyKind: 'finance', totals: true }), col('closing', 'money', { moneyKind: 'finance' }), col('checkedAt', 'datetime'), bool('revised')],
  filters: [PERIOD, LOCATION, STATUS],
  query: {
    totals: async (args) => {
      const res = await getDb().execute<{ s: string | null }>(sql`SELECT coalesce(sum(q.revenue), 0) AS s FROM (${base(args)}) q`);
      return { revenue: num(res.rows[0]?.s) ?? 0 };
    },
    page: (args) => sqlReport({ base, toRow }).page(args), count: (args) => sqlReport({ base, toRow }).count(args) },
};
