// «Расходы» (M-36): все расходы по статьям, точкам и ИП из любого источника. Что считается расходом, решает правило видов
// движения (раздел ОПиУ «расход»): аванс, инкассация, подотчёт, оплата товара и долга, выплата учредителю сюда не попадают.
import { type SQL, sql } from 'drizzle-orm';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, filter, LOCATION, PERIOD, title } from './common';
import { inSectionSql, LIVE_ROW, localizeArticleRows, pnlValueSql, rowConditions, rowDateSql, sumTotals, timezoneOf } from './incomeExpenseSql';
import { moneyReportScope } from './moneyPending';

export const EXPENSE_SOURCES = ['shift', 'doc', 'bank_line', 'payout'] as const;

function base(args: QueryArgs, timezone: string): SQL {
  const day = rowDateSql(timezone);
  return sql`SELECT m.id::text AS row_id, (${day}::text || ':' || lpad(m.id::text, 12, '0')) AS sort_key, ${day}::text AS date, l.name AS location,
      le.name AS entity, a.name AS article, a.system_code AS article_code, m.flow, m.source_kind, m.source_id::text AS source_id, d.number AS doc_number, m.location_id::text AS location_id,
      ${pnlValueSql('expense')}::float8 AS amount
    FROM money_movements m LEFT JOIN locations l ON l.id = m.location_id LEFT JOIN legal_entities le ON le.id = m.legal_entity_id
    LEFT JOIN expense_articles a ON a.id = m.article_id LEFT JOIN money_places mp ON mp.id = m.place_id
    LEFT JOIN money_docs d ON m.source_kind = 'doc' AND d.id = m.source_id
    ${where([inSectionSql('expense'), LIVE_ROW, ...rowConditions(args, timezone),
      // бухгалтер по ИП (область `officialOnly`) видит только безналичные расходы со счетов своих ИП: кассу точки и главную кассу — нет
      args.scope?.legalEntityIds && sql`mp.kind = 'bank_account'`, str(args.filters.source) && sql`m.source_kind = ${args.filters.source}`,
      str(args.filters.article) && sql`m.article_id = ${args.filters.article}::uuid`])}`;
}

/** Ссылка на источник строки: денежный документ — карточка, смена — день точки; у выписки и выплаты своя страница (таски 19, 26). */
function sourceLink(r: Record<string, unknown>): Row[string] {
  if (r.source_kind === 'doc') return { text: `№ ${r.doc_number}`, href: `/money/doc/${r.source_id}` };
  if (r.source_kind === 'shift' && r.location_id) return { text: String(r.date), href: `/a/money/daily?location=${r.location_id}&period_from=${r.date}&period_to=${r.date}` };
  return null;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, date: r.date, location: r.location ?? null, entity: r.entity ?? null, article: r.article ?? null, articleCode: r.article_code ?? null,
  flow: r.flow, source: r.source_kind, sourceRef: sourceLink(r), amount: num(r.amount) });

const query: ReportQuery = {
  page: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow, enrich: localizeArticleRows }).page(args); },
  count: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow, enrich: localizeArticleRows }).count(args); },
  totals: async (args) => sumTotals(base(args, await timezoneOf())),
};

export const expenses: ReportDefinition = {
  id: 'expenses', titleKey: title('expenses'), group: 'money',
  access: (actor) => ['admin', 'chief_accountant', 'point_manager', 'ip_accountant'].includes(actor.role), scope: moneyReportScope,
  columns: [col('date', 'date'), col('location', 'text', { emptyKey: 'incomes.network' }), col('entity', 'text'), col('article', 'text', { emptyKey: 'incomes.noArticle' }),
    col('flow', 'status', { enumKey: 'incomes.flow' }), col('source', 'status', { enumKey: 'incomes.source' }), col('sourceRef', 'link'),
    col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [PERIOD, LOCATION, filter('source', 'status', { options: [...EXPENSE_SOURCES], enumKey: 'incomes.source' })],
  query,
};
