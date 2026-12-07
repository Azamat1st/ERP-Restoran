import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { reportStatusSql, revenueSql } from '@/domain/cash/sql';
import { getSettings } from '@/domain/catalog/settings';
import { inLocalDaysSql, localDaySql } from '@/domain/platform/businessDaySql';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, title } from './common';
import { newestFirst } from './purchases';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);
/** Статусы отчёта дня, которые считаются сданными (как в `revenueSql`). */
const SUBMITTED = sql`('submitted', 'checked', 'closed')`;

/**
 * Строка — завершённая ревизия Маркета (`inventory`, `shelf_count`). Период: день после завершения предыдущей завершённой
 * инвентаризации той же точки (`opening` или `shelf_count`) … день завершения этой — ревизию проводят после закрытия, выручка её дня
 * уже ушла с полки. Выручка и дни без отчёта считаются по этому периоду (`c_from … d_to`); у второй ревизии того же дня он пуст —
 * выручка 0, «Выручка к товару %» пустая, а показанное начало (`d_from`) прижато к дню ревизии, чтобы не было «с 08.12 по 07.12». «Ушло» и «больше учёта» — движения действующей ревизии документа по цене её строк (зафиксирована при завершении);
 * выручка — `cash.revenueSql`. Алиасы — `mr_`.
 */
function marketRevisionsBase({ filters: f }: QueryArgs, tz: string): SQL {
  const period = range(f.period);
  return sql`SELECT d.id::text AS row_id, ${newestFirst(sql`mr_fin.at`)} AS sort_key, l.name AS location, d.number, mr_fin.at AS finished_at,
      to_char(mr_per.d_from, 'YYYY-MM-DD') AS period_from, to_char(mr_per.d_to, 'YYYY-MM-DD') AS period_to, mr_per.c_from <= mr_per.d_to AS has_days,
      mr_mv.gone, mr_mv.surplus, mr_mv.no_price, mr_rv.revenue, mr_nr.days AS days_no_report
    FROM documents d
    JOIN locations l ON l.id = d.location_id
    JOIN LATERAL (SELECT max(e.at) AS at FROM document_events e WHERE e.document_id = d.id AND e.to_status = 'finished') mr_fin ON true
    LEFT JOIN LATERAL (
      SELECT max(pe.at) AS at FROM documents p JOIN document_events pe ON pe.document_id = p.id AND pe.to_status = 'finished'
      WHERE p.location_id = d.location_id AND p.type = 'inventory' AND p.status = 'finished' AND p.kind IN ('opening', 'shelf_count')
        AND p.id <> d.id AND pe.at < mr_fin.at
    ) mr_prev ON true
    CROSS JOIN LATERAL (SELECT coalesce(${localDaySql(sql`mr_prev.at`, tz)} + 1, ${localDaySql(sql`d.created_at`, tz)}) AS c_from,
      ${localDaySql(sql`mr_fin.at`, tz)} AS d_to) mr_cnt
    CROSS JOIN LATERAL (SELECT mr_cnt.c_from, least(mr_cnt.c_from, mr_cnt.d_to) AS d_from, mr_cnt.d_to) mr_per
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(round(-mr_sm.qty_delta * mr_dl.price_per_unit)) FILTER (WHERE mr_sm.qty_delta < 0 AND mr_dl.price_per_unit IS NOT NULL), 0)::float8 AS gone,
        coalesce(sum(round(mr_sm.qty_delta * mr_dl.price_per_unit)) FILTER (WHERE mr_sm.qty_delta > 0 AND mr_dl.price_per_unit IS NOT NULL), 0)::float8 AS surplus,
        count(*) FILTER (WHERE mr_sm.qty_delta <> 0 AND mr_dl.price_per_unit IS NULL)::int AS no_price
      FROM stock_movements mr_sm
      LEFT JOIN document_lines mr_dl ON mr_dl.document_id = mr_sm.document_id AND mr_dl.revision = mr_sm.revision AND mr_dl.product_id = mr_sm.product_id
      WHERE mr_sm.document_id = d.id AND mr_sm.revision = d.current_revision
    ) mr_mv ON true
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(mr_rev.revenue), 0)::float8 AS revenue FROM ${revenueSql('mr_rev')}
      WHERE mr_rev.location_id = d.location_id AND mr_rev.business_date BETWEEN mr_per.c_from AND mr_per.d_to
    ) mr_rv ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS days FROM generate_series(mr_per.c_from, mr_per.d_to, interval '1 day') mr_g(day)
      WHERE NOT EXISTS (SELECT 1 FROM daily_reports mr_dr WHERE mr_dr.location_id = d.location_id AND mr_dr.business_date = mr_g.day::date
        AND ${reportStatusSql('mr_dr')} IN ${SUBMITTED})
    ) mr_nr ON true
    ${where([
      sql`d.type = 'inventory'`,
      sql`d.kind = 'shelf_count'`,
      sql`d.status = 'finished'`,
      period && inLocalDaysSql(sql`mr_fin.at`, period, tz),
      str(f.location) && sql`d.location_id = ${f.location}::uuid`,
    ])}`;
}

const base = async (args: QueryArgs) => marketRevisionsBase(args, (await getSettings()).timezone);
const PCT_DIGITS = 10;

/** «Выручка к товару %» = выручка ÷ «продано и потеряно» × 100; пусто, если знаменатель ≤ 0. */
const revenuePct = (revenue: number, sold: number): number | null => (sold > 0 ? Math.round((revenue / sold) * 100 * PCT_DIGITS) / PCT_DIGITS : null);

function toRow(r: Record<string, unknown>) {
  const goneValue = num(r.gone) ?? 0;
  const surplusValue = num(r.surplus) ?? 0;
  const soldValue = goneValue - surplusValue;
  const revenue = num(r.revenue) ?? 0;
  return { id: r.row_id, documentId: r.row_id, location: r.location, number: num(r.number), finishedAt: iso(r.finished_at),
    periodFrom: r.period_from, periodTo: r.period_to, goneValue, surplusValue, soldValue, noPriceCount: num(r.no_price) ?? 0,
    revenue, revenuePct: r.has_days === false ? null : revenuePct(revenue, soldValue), daysNoReport: num(r.days_no_report) ?? 0 };
}

/** «Ревизии Маркета» (R16, часть A2B решение 3): «продано и потеряно» каждой ревизии рядом с выручкой Маркета за тот же период. */
export const market_revisions: ReportDefinition = {
  id: 'market_revisions', titleKey: title('market_revisions'), group: 'goods', access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('number', 'number'), col('finishedAt', 'datetime'), col('periodFrom', 'date'), col('periodTo', 'date'),
    col('goneValue', 'money', { totals: true }), col('surplusValue', 'money', { totals: true }), col('soldValue', 'money', { totals: true }),
    col('noPriceCount', 'number'), col('revenue', 'money', { totals: true, moneyKind: 'finance', labelKey: 'reports.col.periodRevenue' }), col('revenuePct', 'percent'),
    col('daysNoReport', 'number')],
  filters: [PERIOD, LOCATION],
  query: {
    page: async (args) => {
      const b = await base(args);
      return sqlReport({ base: () => b, toRow }).page(args);
    },
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${await base(args)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
    totals: async (args) => {
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.gone), 0)::float8 AS g, coalesce(sum(q.surplus), 0)::float8 AS s,
        coalesce(sum(q.revenue), 0)::float8 AS r FROM (${await base(args)}) q`);
      const t = (res.rows as Record<string, unknown>[])[0] ?? {};
      const goneValue = num(t.g) ?? 0;
      const surplusValue = num(t.s) ?? 0;
      return { goneValue, surplusValue, soldValue: goneValue - surplusValue, revenue: num(t.r) ?? 0 };
    },
  },
};
