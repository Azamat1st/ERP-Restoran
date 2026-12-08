// ОПиУ (M-93): по точкам — выручка, прочие доходы, продукты (получено по цене оценки), комиссии, ФОТ, расходы по статьям;
// прибыль — итог колонки. Выплаты учредителям, оплата товара и долгов, авансы и переводы не входят (правило видов `MONEY_FLOW_RULE`).
// ФОТ — начислением (ведомость + НДФЛ и взносы файла 1С), а не выплатами: выплаты и авансы сотрудникам и уплата налогов с ФОТ в ОПиУ не входят.
// Расходы без точки (общие) делятся между точками долей выручки периода.
// Итог сети (без фильтра точки) считает товар один раз — приёмками закупок: перемещения склад → точка и цех → точка — расход точки,
// но не сети (иначе товар, прошедший склад или цех, шёл бы в прибыль дважды); общие расходы он вычитает целиком, даже когда делить
// по выручке нечего (месяц без выручки). Строки точек от этого не меняются. Тот же итог — `pnlTotal`.
import { type SQL, sql } from 'drizzle-orm';
import { expenseOnCreditSql } from '@/domain/payables';
import { officialTaxAccruedSql } from '@/domain/payroll';
import { valuationPriceSql } from '@/domain/purchasing/prices';
import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { getDb } from '@/db/client';
import { allocateByRevenue } from '@/domain/money';
import { getSettings } from '@/domain/catalog/settings';
import { num, sqlReport, str, where } from '../queries/sql';
import type { Ctx, Money } from '@/domain/platform/types';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, LOCATION, PERIOD, title } from './common';
import { inSectionSql, LIVE_ROW, pnlValueSql, rowDateSql, sumTotals } from './incomeExpenseSql';
import { moneyReportScope } from './moneyPending';
import { daysInMonth, fotAccrued, monthsOfPeriod } from '../revenuePlan';

type Period = { from: string; to: string };

/** Строки денег по точкам: выручка, прочие доходы, комиссии, расходы по статьям (отрицательные). ФОТ здесь нет — он идёт начислением (`staffLines`). */
function moneyLines(args: QueryArgs, timezone: string): SQL {
  const kind = sql`CASE WHEN ${inSectionSql('revenue')} THEN 'revenue' WHEN ${inSectionSql('other_income')} THEN 'other_income'
    WHEN m.flow = 'commission' THEN 'commission' ELSE 'expense' END`;
  const value = sql`(${pnlValueSql('revenue')} + ${pnlValueSql('other_income')} - ${pnlValueSql('expense')})`;
  const period = args.filters.period as Period | null;
  const day = rowDateSql(timezone);
  return sql`SELECT m.location_id::text AS location_id, ${kind} AS kind, m.article_id::text AS article_id, ${value} AS value
    FROM money_movements m
    ${where([sql`(${inSectionSql('revenue')} OR ${inSectionSql('other_income')} OR ${inSectionSql('expense')})`, LIVE_ROW,
      period && sql`${day} >= ${period.from}::date AND ${day} <= ${period.to}::date`])}`;
}

/** Расходы смен «в долг»: расход месяца возникновения долга, а не оплаты (правило и сумма — `payables.expenseOnCreditSql`); статья и точка — как у расхода из кассы. */
function creditLines(args: QueryArgs): SQL {
  const period = args.filters.period as Period | null;
  return sql`SELECT ec.location_id::text AS location_id, 'expense' AS kind, ec.article_id::text AS article_id, -ec.amount AS value
    FROM (${expenseOnCreditSql()}) ec ${where([period && sql`ec.day >= ${period.from}::date AND ec.day <= ${period.to}::date`])}`;
}

/** Приёмка закупки (товар вошёл в сеть), а не перемещения между точками сети. Алиасы — `gl_`. */
const PURCHASE_RECEIPT = sql`EXISTS (SELECT 1 FROM documents gl_src WHERE gl_src.id = r.source_document_id AND gl_src.type = 'purchase')`;

/**
 * Продукты: принятое точкой по цене оценки на момент приёмки (без копии правила — `valuationPriceSql`).
 * `once` — для итога сети: только приёмки закупок, товар считается один раз.
 */
function goodsLines(args: QueryArgs, timezone: string, once = false): SQL {
  const period = args.filters.period as Period | null;
  return sql`SELECT r.location_id::text AS location_id, 'goods' AS kind, NULL::text AS article_id, -(rl.qty * coalesce(vp.price, 0)) AS value
    FROM documents r JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
    LEFT JOIN LATERAL (${valuationPriceSql(sql`rl.product_id`, sql`r.created_at`)}) vp ON true
    ${where([sql`r.type = 'receipt' AND r.status <> 'cancelled'`, period && inLocalDaysSql(sql`r.created_at`, period, timezone), once && PURCHASE_RECEIPT])}`;
}

export type Alloc = { location_id: string; kind: string; article_id: string | null; value: number };
/** Строка ФОТ: начисление точки или общий расход без точки (сотрудники без точки, налоги с ФОТ). */
type StaffLine = Omit<Alloc, 'location_id'> & { location_id: string | null };
/** Части ОПиУ, посчитанные до запроса готовыми функциями владельцев: ФОТ начислением и доли общих расходов по выручке. */
export type PnlParts = { staff: StaffLine[]; shares: Alloc[] };

const lastDayOf = (month: string): string => `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;

/** Месяцы начисления периода: месяц относится к своему последнему дню (ОПиУ соседних периодов в сумме дают ОПиУ общего); без периода — все месяцы с табелем, начислениями или файлом 1С. */
async function staffMonths(period: Period | null): Promise<string[]> {
  if (period) return monthsOfPeriod(period.from, period.to).filter((month) => lastDayOf(month) <= period.to);
  const found = await getDb().execute(sql`SELECT DISTINCT to_char(work_date, 'YYYY-MM') AS month FROM timesheet_entries
    UNION SELECT month FROM payroll_adjustments UNION SELECT month FROM official_pay_rows`);
  return found.rows.map((r) => String(r.month));
}

/**
 * ФОТ в ОПиУ = начислено + НДФЛ и взносы из файла 1С, а не выплаты месяца. Начислено — правило владельца `fotAccrued` (тот же расчёт,
 * что у плитки «ФОТ %») у точки сотрудника; сотрудники без точки и налоги действующего файла 1С (`payroll.officialTaxAccruedSql`) — общий расход без точки.
 */
export async function staffLines(args: QueryArgs): Promise<StaffLine[]> {
  const months = await staffMonths(args.filters.period as Period | null);
  if (months.length === 0) return [];
  const lines: StaffLine[] = [];
  const add = (locationId: string | null, amount: Money) => { if (amount !== 0) lines.push({ location_id: locationId, kind: 'staff', article_id: null, value: -amount }); };
  for (const month of months) {
    const { total, byLocation } = await fotAccrued(args.ctx, month, undefined, null);
    for (const [locationId, amount] of byLocation) add(locationId, amount);
    add(null, total - [...byLocation.values()].reduce((sum, v) => sum + v, 0));
  }
  const taxes = await getDb().execute(sql`SELECT coalesce(sum(t.ndfl + t.contributions), 0)::text AS v FROM ${officialTaxAccruedSql()} t
    WHERE t.month IN (${sql.join(months.map((m) => sql`${m}`), sql`, `)})`);
  add(null, Number(taxes.rows[0]?.v ?? 0));
  return lines;
}

/** Общие расходы (без точки) делит готовая функция владельца `allocateByRevenue` (остаток копеек — точке с наибольшей выручкой): строки долей. */
export async function sharedShares(args: QueryArgs, timezone: string, staff: StaffLine[]): Promise<Alloc[]> {
  const s = sql`WITH s AS (${moneyLines(args, timezone)} UNION ALL ${creditLines(args)} UNION ALL ${goodsLines(args, timezone)} UNION ALL ${allocValues(staff)})`;
  const db = getDb();
  const rev = await db.execute(sql`${s} SELECT location_id, sum(value)::text AS v FROM s WHERE kind = 'revenue' AND location_id IS NOT NULL GROUP BY location_id`);
  const shared = await db.execute(sql`${s} SELECT kind, article_id, sum(value)::text AS v FROM s WHERE location_id IS NULL AND kind <> 'revenue' GROUP BY kind, article_id`);
  const revenues = rev.rows.map((r) => ({ locationId: String(r.location_id), revenue: Number(r.v) }));
  return shared.rows.flatMap((r) => allocateByRevenue(Number(r.v), revenues).map((p): Alloc =>
    ({ location_id: p.locationId, kind: String(r.kind), article_id: r.article_id === null ? null : String(r.article_id), value: p.share })));
}

const allocValues = (rows: (Alloc | StaffLine)[]): SQL => (rows.length === 0
  ? sql`SELECT NULL::text AS location_id, NULL::text AS kind, NULL::text AS article_id, 0::bigint AS value WHERE false`
  : sql`SELECT * FROM (VALUES ${sql.join(rows.map((r) => sql`(${r.location_id}::text, ${r.kind}::text, ${r.article_id}::text, ${r.value}::bigint)`), sql`, `)}) AS v(location_id, kind, article_id, value)`);

/** Общие расходы целиком, без точки (итог сети): их сумма не зависит от того, есть ли выручка, по которой их делить. */
const SHARED_WHOLE = sql`SELECT s.location_id, s.kind, s.article_id, s.value FROM s WHERE s.location_id IS NULL AND s.kind <> 'revenue'`;

/** Части ОПиУ для `pnlBase`: ФОТ начислением и доли общих расходов (в них входят и общие строки ФОТ). */
export async function pnlParts(args: QueryArgs, timezone: string): Promise<PnlParts> {
  const staff = await staffLines(args);
  return { staff, shares: await sharedShares(args, timezone, staff) };
}

/**
 * Прямые строки точек + доли общих расходов (из `pnlParts`).
 * `network` — итог сети: товар только приёмками закупок, общие расходы целиком (а не долями выручки).
 */
export function pnlBase(args: QueryArgs, timezone: string, parts: PnlParts, opts: { network?: boolean } = {}): SQL {
  const picked = str(args.filters.location);
  const scopeIds = args.scope?.locationIds;
  return sql`WITH s AS (${moneyLines(args, timezone)} UNION ALL ${creditLines(args)} UNION ALL ${goodsLines(args, timezone, opts.network)} UNION ALL ${allocValues(parts.staff)}),
      lines AS (
        SELECT s.location_id, s.kind, s.article_id, s.value, false AS is_shared FROM s WHERE s.location_id IS NOT NULL
        UNION ALL
        SELECT sh.location_id, sh.kind, sh.article_id, sh.value, true FROM (${opts.network ? SHARED_WHOLE : allocValues(parts.shares)}) sh)
    SELECT l.location_id AS location_id, (coalesce(l.location_id, '') || ':' || l.kind || ':' || coalesce(l.article_id, '') || ':' || l.is_shared::text) AS row_id,
      (coalesce(loc.name, '') || ':' || l.kind || ':' || coalesce(a.name, '') || ':' || l.is_shared::text) AS sort_key,
      loc.name AS location, l.kind, a.name AS article, l.is_shared AS shared, sum(l.value)::float8 AS amount
    FROM lines l LEFT JOIN locations loc ON loc.id = l.location_id::uuid LEFT JOIN expense_articles a ON a.id = l.article_id::uuid
    ${where([picked && sql`l.location_id = ${picked}`, scopeIds && (scopeIds.length > 0 ? sql`l.location_id IN (${sql.join(scopeIds.map((id) => sql`${id}`), sql`, `)})` : sql`FALSE`)])}
    GROUP BY l.location_id, loc.name, l.kind, l.article_id, a.name, l.is_shared
    HAVING sum(l.value) <> 0`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, location: r.location ?? null, kind: r.kind, article: r.article ?? null,
  shared: Boolean(r.shared), amount: num(r.amount) });

const prepared = async (args: QueryArgs) => {
  const tz = (await getSettings()).timezone;
  return { tz, parts: await pnlParts(args, tz) };
};
/** Итог сети: ни точки в фильтре, ни области по точкам. */
const isNetwork = (args: QueryArgs): boolean => !str(args.filters.location) && !args.scope?.locationIds;

const spec = (tz: string, parts: PnlParts) => sqlReport({ base: (a) => pnlBase(a, tz, parts), toRow });
const query: ReportQuery = {
  page: async (args) => { const p = await prepared(args); return spec(p.tz, p.parts).page(args); },
  count: async (args) => { const p = await prepared(args); return spec(p.tz, p.parts).count(args); },
  totals: async (args) => {
    if (isNetwork(args)) return { amount: await pnlTotal(args.ctx, args.filters.period as Period) };
    const p = await prepared(args);
    return sumTotals(pnlBase(args, p.tz, p.parts));
  },
};

/** Итог ОПиУ сети за период (R51) — то же число, что итог отчёта `pnl` без фильтра точки; копейки целые. */
export async function pnlTotal(ctx: Ctx, period: Period): Promise<Money> {
  const args: QueryArgs = { ctx, filters: { period }, scope: null };
  const tz = (await getSettings()).timezone;
  return Math.round(Number((await sumTotals(pnlBase(args, tz, { staff: await staffLines(args), shares: [] }, { network: true }))).amount ?? 0));
}

export const pnl: ReportDefinition = {
  id: 'pnl', titleKey: title('pnl'), group: 'money',
  access: (actor) => actor.role === 'admin' || actor.role === 'chief_accountant', scope: moneyReportScope,
  columns: [col('location', 'text', { emptyKey: 'reports.noLocation' }), col('kind', 'status', { enumKey: 'reports.pnlKind' }),
    col('article', 'text', { emptyKey: 'reports.noArticle' }), col('shared', 'status', { enumKey: 'reports.bool' }),
    col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [{ ...PERIOD, required: true }, LOCATION],
  query,
};
