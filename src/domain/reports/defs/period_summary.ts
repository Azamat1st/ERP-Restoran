import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { POINT_TYPES, reportStatusSql, revenueSql } from '@/domain/cash';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { toLocationSql } from '@/domain/ledger/access';
import { externalFlowSql } from '@/domain/money';
import { localDateIn } from '@/domain/platform/businessDay';
import { inLocalDaysSql, localDaySql } from '@/domain/platform/businessDaySql';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, title } from './common';
import { LIVE_ROW, pnlValueSql, rowDateSql } from './incomeExpenseSql';
import { purchaseSumSql } from './purchases';

type Period = { from: string; to: string };
const range = (v: unknown): Period | null => (v && typeof v === 'object' ? (v as Period) : null);
const pointTypesSql = sql.join(POINT_TYPES.map((t) => sql`${t}`), sql`, `);
/** Порядок строк: рестораны, Маркет, склад, цеха, прочие; «Без точки» — последней. */
const TYPE_ORDER = sql`CASE l.type WHEN 'restaurant' THEN '1' WHEN 'market' THEN '2' WHEN 'warehouse' THEN '3' WHEN 'cex' THEN '4' ELSE '5' END`;
const NONE_ROW_ID = 'none';

/**
 * Отчёт за период (R40–R45, решение 1 части D+E): строка на точку и «Без точки», итог сети — суммой тех же строк.
 * Каждое число — правилом владельца: выручка — `cash.revenueSql`, расход — значение ОПиУ (`pnlValueSql`, прямо по точке, без деления общих),
 * приход и уход — `externalFlowSql` (перемещения, начальный остаток и корректировка не входят), закупки — `purchaseSumSql` по точке `toLocationSql`.
 * Оборот = приход + уход, чистый поток = приход − уход. Отчёты дня — только у точек продаж (`POINT_TYPES`); «нет отчёта» — дни
 * с max(начало периода, день заведения точки) по min(конец периода, вчера) без отчёта дня. Алиасы CTE — `ps_`-префикса не требуют: запрос свой.
 */
function base(args: QueryArgs, s: Settings): SQL {
  const period = range(args.filters.period);
  const location = str(args.filters.location);
  const tz = s.timezone;
  const today = localDateIn(args.ctx.now, tz);
  const onDate = (expr: SQL) => (period ? sql`${expr} >= ${period.from}::date AND ${expr} <= ${period.to}::date` : null);
  const from = period ? sql`${period.from}::date` : localDaySql(sql`l.created_at`, tz);
  const to = period ? sql`least(${period.to}::date, ${today}::date - 1)` : sql`${today}::date - 1`;
  const ext = externalFlowSql(sql`m.flow`);
  const noneRow = location ? sql`` : sql`UNION ALL
    SELECT ${NONE_ROW_ID} AS row_id, '9' AS sort_key, NULL::text AS location, NULL::float8 AS revenue, coalesce(mm.expenses, 0)::float8 AS expenses,
      coalesce(mm.money_in, 0)::float8 AS money_in, coalesce(mm.money_out, 0)::float8 AS money_out, coalesce(pu.purchases, 0)::float8 AS purchases,
      NULL::float8 AS reports_submitted, NULL::float8 AS reports_partial, NULL::float8 AS reports_missing
    FROM (SELECT 1) one LEFT JOIN mm ON mm.location_id IS NULL LEFT JOIN pu ON pu.location_id IS NULL`;
  return sql`WITH
    rv AS (SELECT rev.location_id, sum(rev.revenue) AS revenue FROM ${revenueSql('rev')} ${where([onDate(sql`rev.business_date`)])} GROUP BY rev.location_id),
    mm AS (SELECT m.location_id, sum(${pnlValueSql('expense')}) AS expenses,
        coalesce(sum(m.amount_delta) FILTER (WHERE m.amount_delta > 0 AND ${ext}), 0) AS money_in,
        coalesce(sum(-m.amount_delta) FILTER (WHERE m.amount_delta < 0 AND ${ext}), 0) AS money_out
      FROM money_movements m ${where([LIVE_ROW, onDate(rowDateSql(tz))])} GROUP BY m.location_id),
    pu AS (SELECT ${toLocationSql('d')} AS location_id, sum(${purchaseSumSql('d')}) AS purchases FROM documents d
      ${where([sql`d.type = 'purchase' AND d.status <> 'cancelled'`, period && inLocalDaysSql(sql`d.created_at`, period, tz)])} GROUP BY 1),
    dr AS (SELECT r.location_id, count(*) FILTER (WHERE ${reportStatusSql('r')} IN ('submitted', 'checked', 'closed')) AS submitted,
        count(*) FILTER (WHERE ${reportStatusSql('r')} = 'draft') AS partial
      FROM daily_reports r ${where([onDate(sql`r.business_date`)])} GROUP BY r.location_id),
    ms AS (SELECT l.id AS location_id, count(*) AS missing FROM locations l
      CROSS JOIN LATERAL generate_series(greatest(${from}, ${localDaySql(sql`l.created_at`, tz)}), ${to}, interval '1 day') AS g(day)
      WHERE l.is_active AND l.type IN (${pointTypesSql})
        AND NOT EXISTS (SELECT 1 FROM daily_reports r2 WHERE r2.location_id = l.id AND r2.business_date = g.day::date)
      GROUP BY l.id),
    pts AS (SELECT l.id::text AS row_id, ${TYPE_ORDER} || l.name AS sort_key, l.name AS location, l.type IN (${pointTypesSql}) AS is_point, l.is_active,
        rv.revenue, mm.expenses, mm.money_in, mm.money_out, pu.purchases, dr.submitted, dr.partial, ms.missing
      FROM locations l LEFT JOIN rv ON rv.location_id = l.id LEFT JOIN mm ON mm.location_id = l.id LEFT JOIN pu ON pu.location_id = l.id
        LEFT JOIN dr ON dr.location_id = l.id LEFT JOIN ms ON ms.location_id = l.id
      ${where([location && sql`l.id = ${location}::uuid`,
        sql`(l.is_active OR coalesce(rv.revenue, 0) <> 0 OR coalesce(mm.expenses, 0) <> 0 OR coalesce(mm.money_in, 0) <> 0 OR coalesce(mm.money_out, 0) <> 0
          OR coalesce(pu.purchases, 0) <> 0 OR coalesce(dr.submitted, 0) + coalesce(dr.partial, 0) > 0)`])})
    SELECT q.*, (q.money_in + q.money_out)::float8 AS turnover, (q.money_in - q.money_out)::float8 AS net_flow FROM (
      SELECT row_id, sort_key, location, CASE WHEN is_point THEN coalesce(revenue, 0) END::float8 AS revenue, coalesce(expenses, 0)::float8 AS expenses,
        coalesce(money_in, 0)::float8 AS money_in, coalesce(money_out, 0)::float8 AS money_out, coalesce(purchases, 0)::float8 AS purchases,
        CASE WHEN is_point THEN coalesce(submitted, 0) END::float8 AS reports_submitted, CASE WHEN is_point THEN coalesce(partial, 0) END::float8 AS reports_partial,
        CASE WHEN is_point AND is_active THEN coalesce(missing, 0) END::float8 AS reports_missing
      FROM pts
      ${noneRow}) q`;
}

const FIGURES: Array<[key: string, column: string]> = [['revenue', 'revenue'], ['expenses', 'expenses'], ['moneyIn', 'money_in'], ['moneyOut', 'money_out'],
  ['turnover', 'turnover'], ['netFlow', 'net_flow'], ['purchases', 'purchases'], ['reportsSubmitted', 'reports_submitted'], ['reportsPartial', 'reports_partial'],
  ['reportsMissing', 'reports_missing']];

const toRow = (r: Record<string, unknown>): Row =>
  ({ id: r.row_id, location: r.location ?? null, ...Object.fromEntries(FIGURES.map(([key, column]) => [key, num(r[column])])) });

const query: ReportQuery = {
  page: async (args) => { const s = await getSettings(); return sqlReport({ base: () => base(args, s), toRow }).page(args); },
  count: async (args) => { const s = await getSettings(); return sqlReport({ base: () => base(args, s), toRow: () => ({}) }).count(args); },
  // Итог сети — сумма тех же строк: сеть = Σ точек + «Без точки»; у колонок, пустых во всех строках, итог тоже пуст.
  totals: async (args) => {
    const s = await getSettings();
    const sums = sql.join(FIGURES.map(([key, column]) => sql`sum(q.${sql.raw(column)})::float8 AS ${sql.raw(`"${key}"`)}`), sql`, `);
    const res = await getDb().execute(sql`SELECT ${sums} FROM (${base(args, s)}) q`);
    const r = (res.rows as Record<string, unknown>[])[0] ?? {};
    return Object.fromEntries(FIGURES.map(([key]) => [key, num(r[key])]));
  },
};

const finance = { moneyKind: 'finance' as const, totals: true };

/** Отчёт за период (R40): учредитель и гл. бухгалтер; кнопки «Прошлая неделя» / «Прошлый месяц» над таблицей (`periodPresets`). */
export const period_summary: ReportDefinition = {
  id: 'period_summary', titleKey: title('period_summary'), group: 'money', access: adminOnly, scope: noScope, periodPresets: true,
  columns: [col('location', 'text', { emptyKey: 'reports.noLocation' }), col('revenue', 'money', finance), col('expenses', 'money', finance),
    col('moneyIn', 'money', finance), col('moneyOut', 'money', finance), col('turnover', 'money', finance), col('netFlow', 'money', finance),
    col('purchases', 'money', { totals: true }), col('reportsSubmitted', 'number', { totals: true }), col('reportsPartial', 'number', { totals: true }),
    col('reportsMissing', 'number', { totals: true })],
  filters: [{ ...PERIOD, required: true }, LOCATION],
  query,
};
