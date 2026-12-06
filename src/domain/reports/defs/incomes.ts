// «Доходы» (M-34): выручка по точкам и дням (только из смен), прочие доходы по статьям и излишки кассы. Прочие доходы в выручку не входят.
// Бухгалтер по ИП (С13) видит поступления на счета своих ИП — безнал.
import { type SQL, sql } from 'drizzle-orm';
import { num, sqlReport, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, LOCATION, PERIOD, title } from './common';
import { inSectionSql, LIVE_ROW, localizeArticleRows, pnlValueSql, rowConditions, rowDateSql, sumTotals, timezoneOf } from './incomeExpenseSql';
import { moneyReportScope } from './moneyPending';

/** Выручка собирается в строку на точку и день, остальное — на статью: «Излишки кассы» и «Аренда» — обычные статьи прочих доходов. */
function base(args: QueryArgs, timezone: string): SQL {
  const day = rowDateSql(timezone);
  const isIp = Boolean(args.scope?.legalEntityIds);
  const kind = sql`CASE WHEN ${inSectionSql('revenue')} THEN 'revenue' WHEN m.flow = 'cash_surplus' THEN 'cash_surplus' ELSE 'other_income' END`;
  return sql`SELECT (x.date || ':' || coalesce(x.location_id, '') || ':' || x.kind || ':' || coalesce(x.article_id, '')) AS row_id,
      (x.date || ':' || coalesce(x.location, '') || ':' || x.kind || ':' || coalesce(x.article, '')) AS sort_key,
      x.date, x.location, x.kind, x.article, x.article_code, sum(x.value)::float8 AS amount
    FROM (SELECT ${day}::text AS date, m.location_id::text AS location_id, l.name AS location, ${kind} AS kind, ia.id::text AS article_id, ia.name AS article, ia.system_code AS article_code,
        (${pnlValueSql('revenue')} + ${pnlValueSql('other_income')}) AS value
      FROM money_movements m LEFT JOIN locations l ON l.id = m.location_id LEFT JOIN income_articles ia ON ia.id = m.article_id AND m.flow = 'other_income'
      LEFT JOIN money_places mp ON mp.id = m.place_id
      ${where([sql`(${inSectionSql('revenue')} OR ${inSectionSql('other_income')})`, LIVE_ROW, ...rowConditions(args, timezone),
        isIp && sql`mp.kind = 'bank_account' AND m.flow = 'other_income'`])}) x
    GROUP BY x.date, x.location_id, x.location, x.kind, x.article_id, x.article, x.article_code`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, date: r.date, location: r.location ?? null, kind: r.kind,
  article: r.article ?? null, articleCode: r.article_code ?? null, amount: num(r.amount) });

const query: ReportQuery = {
  page: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow, enrich: localizeArticleRows }).page(args); },
  count: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow, enrich: localizeArticleRows }).count(args); },
  totals: async (args) => sumTotals(base(args, await timezoneOf())),
};

export const incomes: ReportDefinition = {
  id: 'incomes', titleKey: title('incomes'), group: 'money',
  access: (actor) => ['admin', 'chief_accountant', 'point_manager', 'ip_accountant'].includes(actor.role), scope: moneyReportScope,
  columns: [col('date', 'date'), col('location', 'text', { emptyKey: 'incomes.network' }), col('kind', 'status', { enumKey: 'incomes.kind' }),
    col('article', 'text', { emptyKey: 'incomes.noArticle' }), col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [PERIOD, LOCATION],
  query,
};
