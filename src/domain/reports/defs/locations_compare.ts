import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { num, sqlReport, str, where } from '../queries/sql';
import { plusesMinusesSql } from '../plusesMinuses';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, title } from './common';
import { LIVE_ROW, pnlValueSql, rowDateSql } from './incomeExpenseSql';
import { receivedUnitPriceSql } from '@/domain/purchasing/prices';
import { pnlBase, sharedShares, type Alloc } from './pnl';
import { fotAccrued, fotPercent, monthPlans, monthsOfPeriod, percentOfPlan, periodPlan } from '../revenuePlan';
import { revenueRows } from '../founders/queries';
import type { Money } from '@/domain/platform/types';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

const PERCENT = 100;
const TENTHS = 10;
type Period = { from: string; to: string };
type Ext = { plan: Money | null; fotPct: number | null };

/** Доля `part` от `whole` в процентах (один знак); знаменателя нет — null: пусто, а не ноль. */
const share = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * PERCENT * TENTHS) / TENTHS : null);

/**
 * Сравнение ресторанов (M-92): строка на ресторан и Маркет. Товарная часть — приёмок, принято ₽ (правило отчёта received), минус и плюс
 * (единственный источник `plusesMinusesSql`), открытые тревоги. Деньги дела (`moneyKind: 'finance'`) — по движениям денег и тем же
 * фрагментам, что ОПиУ: выручка, расходы, прибыль и продукты берутся из `pnlBase` (общие расходы — долей выручки, как в ОПиУ).
 * План и ФОТ % — общие правила `revenuePlan.ts` (те же, что у экрана учредителей); чеки — из Z-отчётов смен; расхождения кассы — денежные,
 * как в отчёте cash_discrepancies. Нет данных за период — пусто, не ноль.
 */
function base(args: QueryArgs, s: Settings, shares: Alloc[], ext: Map<string, Ext>): SQL {
  const { filters: f } = args;
  const period = range(f.period);
  const where_ = str(f.location);
  const shiftPeriod = period && sql`r.business_date >= ${period.from}::date AND r.business_date <= ${period.to}::date`;
  const extValues = ext.size === 0
    ? sql`SELECT NULL::text AS location_id, NULL::float8 AS plan, NULL::float8 AS fot_pct WHERE false`
    : sql`SELECT * FROM (VALUES ${sql.join([...ext].map(([id, e]) => sql`(${id}::text, ${e.plan}::float8, ${e.fotPct}::float8)`), sql`, `)}) AS v(location_id, plan, fot_pct)`;
  return sql`WITH rec AS (
      SELECT r.location_id, count(DISTINCT r.id)::int AS n, coalesce(sum(rl.qty * ${receivedUnitPriceSql()}), 0)::float8 AS v
      FROM documents r JOIN documents i ON i.id = r.source_document_id
      JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
      ${where([sql`r.type = 'receipt' AND r.status <> 'cancelled'`, period && inLocalDaysSql(sql`r.created_at`, period, s.timezone)])}
      GROUP BY r.location_id),
    pm AS (
      SELECT q.location_id, coalesce(sum(-q.value) FILTER (WHERE q.value < 0), 0)::float8 AS minus,
        coalesce(sum(q.value) FILTER (WHERE q.value > 0), 0)::float8 AS plus
      FROM (${plusesMinusesSql({ from: period?.from ?? null, to: period?.to ?? null }, s.timezone)}) q GROUP BY q.location_id),
    fin AS (
      SELECT m.location_id::text AS location_id, coalesce(sum(${pnlValueSql('revenue')}), 0)::float8 AS revenue, coalesce(sum(${pnlValueSql('expense')}), 0)::float8 AS expenses,
        coalesce(sum(${pnlValueSql('revenue')}) FILTER (WHERE m.flow = 'revenue_cash'), 0)::float8 AS cash_revenue
      FROM money_movements m
      ${where([sql`m.location_id IS NOT NULL`, LIVE_ROW, period && sql`${rowDateSql(s.timezone)} >= ${period.from}::date AND ${rowDateSql(s.timezone)} <= ${period.to}::date`])}
      GROUP BY m.location_id),
    pl AS (
      SELECT p.location_id, sum(p.amount)::float8 AS profit, coalesce(-sum(p.amount) FILTER (WHERE p.kind = 'goods'), 0)::float8 AS goods
      FROM (${pnlBase(args, s.timezone, shares)}) p WHERE p.location_id IS NOT NULL GROUP BY p.location_id),
    cd AS (
      SELECT r.location_id::text AS location_id, sum(sh.diff)::float8 AS diff
      FROM shifts sh JOIN daily_reports r ON r.id = sh.report_id
      ${where([sql`sh.status = 'submitted' AND coalesce(sh.diff, 0) <> 0`, shiftPeriod])} GROUP BY r.location_id),
    chk AS (
      SELECT r.location_id::text AS location_id, sum(z.checks_count)::float8 AS n
      FROM z_reports z JOIN shifts sh ON sh.id = z.shift_id AND z.revision = sh.current_revision JOIN daily_reports r ON r.id = sh.report_id
      ${where([sql`sh.status = 'submitted' AND z.checks_count IS NOT NULL`, shiftPeriod])} GROUP BY r.location_id),
    ext AS (${extValues}),
    opn AS (SELECT a.location_id::text AS location_id, count(*)::int AS n FROM alerts a
      WHERE a.status IN ('open', 'waiting_explanation') AND a.location_id IS NOT NULL GROUP BY a.location_id)
    SELECT l.id::text AS row_id, l.name AS sort_key, l.name AS location, coalesce(rec.n, 0) AS receipts_count, coalesce(rec.v, 0) AS received_value,
      coalesce(pm.minus, 0) AS shortage_value, coalesce(pm.plus, 0) AS surplus_value, coalesce(opn.n, 0) AS open_alerts,
      coalesce(fin.revenue, 0) AS revenue, coalesce(fin.expenses, 0) AS expenses, coalesce(fin.cash_revenue, 0) AS cash_revenue,
      coalesce(pl.profit, 0) AS profit, coalesce(pl.goods, 0) AS goods, cd.diff AS cash_diff, chk.n AS checks, ext.plan AS plan, ext.fot_pct AS fot_pct
    FROM locations l LEFT JOIN fin ON fin.location_id = l.id::text LEFT JOIN rec ON rec.location_id = l.id LEFT JOIN pm ON pm.location_id = l.id::text
      LEFT JOIN opn ON opn.location_id = l.id::text LEFT JOIN pl ON pl.location_id = l.id::text LEFT JOIN cd ON cd.location_id = l.id::text
      LEFT JOIN chk ON chk.location_id = l.id::text LEFT JOIN ext ON ext.location_id = l.id::text
    ${where([sql`l.is_active AND l.type IN ('restaurant', 'market')`, where_ && sql`l.id = ${where_}::uuid`])}`;
}

/** Общие расходы, план и ФОТ % периода: считаются готовыми функциями владельцев до запроса и подставляются в него значениями. */
async function prepare(args: QueryArgs, s: Settings): Promise<{ shares: Alloc[]; ext: Map<string, Ext> }> {
  const period = range(args.filters.period) as Period | null;
  const shares = await sharedShares(args, s.timezone);
  if (!period) return { shares, ext: new Map() };
  const months = monthsOfPeriod(period.from, period.to);
  const [plans, ids, revenue] = await Promise.all([monthPlans(months),
    getDb().execute(sql`SELECT id::text AS id FROM locations WHERE is_active AND type IN ('restaurant', 'market')`),
    revenueRows({ from: `${months[0]}-01`, to: period.to, locationIds: null })]);
  const accrued = new Map<string, Money>();
  for (const month of months) {
    for (const [id, v] of (await fotAccrued(args.ctx, month, undefined, null)).byLocation) accrued.set(id, (accrued.get(id) ?? 0) + v);
  }
  const ext = new Map((ids.rows as { id: string }[]).map(({ id }): [string, Ext] => {
    const rev = revenue.filter((r) => r.locationId === id).reduce((sum, r) => sum + r.revenue, 0);
    return [id, { plan: periodPlan(plans, id, period.from, period.to), fotPct: accrued.has(id) ? fotPercent(accrued.get(id) ?? 0, rev) : null }];
  }));
  return { shares, ext };
}

const nullable = num;
const zero = (v: unknown): number => num(v) ?? 0;
const averageCheck = (revenue: number, checks: number | null): number | null => (checks && checks > 0 ? Math.round(revenue / checks) : null);

function toRow(r: Record<string, unknown>): Row {
  const revenue = zero(r.revenue);
  const checks = nullable(r.checks);
  return { id: r.row_id, location: r.location, revenue, planPct: percentOfPlan(revenue, nullable(r.plan)), checksCount: checks, averageCheck: averageCheck(revenue, checks),
    cashShare: share(zero(r.cash_revenue), revenue), fotPct: nullable(r.fot_pct), goodsPct: share(zero(r.goods), revenue), expenses: zero(r.expenses), profit: zero(r.profit),
    cashDiff: nullable(r.cash_diff), receiptsCount: zero(r.receipts_count), receivedValue: zero(r.received_value), shortageValue: zero(r.shortage_value),
    surplusValue: zero(r.surplus_value), openAlerts: zero(r.open_alerts) };
}

const query: ReportQuery = {
  page: async (args) => { const s = await getSettings(); const p = await prepare(args, s); return sqlReport({ base: () => base(args, s, p.shares, p.ext), toRow }).page(args); },
  count: async (args) => { const s = await getSettings(); const p = await prepare(args, s); return sqlReport({ base: () => base(args, s, p.shares, p.ext), toRow: () => ({}) }).count(args); },
  totals: async (args) => {
    const s = await getSettings();
    const p = await prepare(args, s);
    const res = await getDb().execute(sql`SELECT coalesce(sum(q.receipts_count), 0)::int AS rc, coalesce(sum(q.received_value), 0)::float8 AS rv,
      coalesce(sum(q.shortage_value), 0)::float8 AS sv, coalesce(sum(q.surplus_value), 0)::float8 AS pv, coalesce(sum(q.open_alerts), 0)::int AS oa,
      coalesce(sum(q.revenue), 0)::float8 AS rev, coalesce(sum(q.expenses), 0)::float8 AS exp, coalesce(sum(q.cash_revenue), 0)::float8 AS cash,
      coalesce(sum(q.profit), 0)::float8 AS profit, coalesce(sum(q.goods), 0)::float8 AS goods, sum(q.cash_diff)::float8 AS cd, sum(q.checks)::float8 AS checks,
      coalesce(sum(q.revenue) FILTER (WHERE q.checks IS NOT NULL), 0)::float8 AS rev_checked,
      coalesce(sum(q.revenue) FILTER (WHERE q.plan IS NOT NULL), 0)::float8 AS rev_planned, sum(q.plan)::float8 AS plan
      FROM (${base(args, s, p.shares, p.ext)}) q`);
    const r = (res.rows as Record<string, unknown>[])[0] ?? {};
    const revenue = zero(r.rev);
    const checks = nullable(r.checks);
    return { receiptsCount: zero(r.rc), receivedValue: zero(r.rv), shortageValue: zero(r.sv), surplusValue: zero(r.pv), openAlerts: zero(r.oa), revenue, expenses: zero(r.exp),
      profit: zero(r.profit), cashDiff: nullable(r.cd), checksCount: checks, averageCheck: averageCheck(zero(r.rev_checked), checks), cashShare: share(zero(r.cash), revenue),
      goodsPct: share(zero(r.goods), revenue), planPct: percentOfPlan(zero(r.rev_planned), nullable(r.plan)) };
  },
};

export const locations_compare: ReportDefinition = {
  id: 'locations_compare', titleKey: title('locations_compare'), group: 'money', access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('revenue', 'money', { moneyKind: 'finance', totals: true }), col('planPct', 'percent', { totals: true }),
    col('checksCount', 'number', { totals: true }), col('averageCheck', 'money', { moneyKind: 'finance', totals: true }), col('cashShare', 'percent', { totals: true }),
    col('fotPct', 'percent'), col('goodsPct', 'percent', { totals: true }), col('expenses', 'money', { moneyKind: 'finance', totals: true }),
    col('profit', 'money', { moneyKind: 'finance', totals: true }), col('cashDiff', 'money', { moneyKind: 'finance', totals: true }),
    col('receiptsCount', 'number', { totals: true }), col('receivedValue', 'money', { totals: true }),
    col('shortageValue', 'money', { totals: true }), col('surplusValue', 'money', { totals: true }), col('openAlerts', 'number', { totals: true })],
  filters: [PERIOD, LOCATION],
  query,
};
