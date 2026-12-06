// ДДС (M.3.11, M-62): движение денег по ИП, точкам и разделам `MONEY_FLOW_RULE` за период. Остаток на начало — движения до «с»,
// внутренние движения (комиссия «в пути», недостача до решения) — раздел `internal`: сумма строк = «Наши деньги» на конец периода.
import { type SQL, sql } from 'drizzle-orm';
import { ddsSectionSql } from '@/domain/money/flow';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, LOCATION, PERIOD, title } from './common';
import { rowDateSql, sumTotals, timezoneOf } from './incomeExpenseSql';
import { locationConditions } from './locationScope';
import { moneyReportScope } from './moneyPending';

type Period = { from?: string | null; to?: string | null };

/** Условия ДДС: до конца периода включительно (начало — в разделе остатка), область по точкам и ИП; бух. по ИП — только счета. */
function conditions(args: QueryArgs, timezone: string): (SQL | "" | null | undefined | false)[] {
  const { to } = (args.filters.period && typeof args.filters.period === 'object' ? args.filters.period : {}) as Period;
  const entities = args.scope?.legalEntityIds;
  return [
    sql`m.place_id IS NOT NULL`,
    ...locationConditions(args, sql`m.location_id`),
    str(to) && sql`${rowDateSql(timezone)} <= ${to}::date`,
    entities && (entities.length > 0
      ? sql`m.legal_entity_id IN (${sql.join(entities.map((id) => sql`${id}::uuid`), sql`, `)}) AND mp.kind = 'bank_account'`
      : sql`FALSE`),
  ];
}

export function moneyFlowBase(args: QueryArgs, timezone: string): SQL {
  const { from } = (args.filters.period && typeof args.filters.period === 'object' ? args.filters.period : {}) as Period;
  const section = str(from)
    ? sql`CASE WHEN ${rowDateSql(timezone)} < ${from}::date THEN 'balance_start' ELSE coalesce(${ddsSectionSql(sql`m.flow`)}, 'internal') END`
    : sql`coalesce(${ddsSectionSql(sql`m.flow`)}, 'internal')`;
  return sql`SELECT (coalesce(x.entity_id, '') || ':' || coalesce(x.location_id, '') || ':' || x.section) AS row_id,
      (coalesce(x.entity, '') || ':' || coalesce(x.location, '') || ':' || x.section) AS sort_key,
      x.entity, x.location, x.section, sum(x.value)::float8 AS amount
    FROM (SELECT le.id::text AS entity_id, le.name AS entity, m.location_id::text AS location_id, l.name AS location, ${section} AS section, m.amount_delta AS value
      FROM money_movements m JOIN money_places mp ON mp.id = m.place_id
      LEFT JOIN legal_entities le ON le.id = m.legal_entity_id LEFT JOIN locations l ON l.id = m.location_id
      ${where(conditions(args, timezone))}) x
    GROUP BY x.entity_id, x.entity, x.location_id, x.location, x.section`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, legalEntity: r.entity ?? null, location: r.location ?? null, section: r.section, amount: num(r.amount) });

const query: ReportQuery = {
  page: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => moneyFlowBase(a, tz), toRow }).page(args); },
  count: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => moneyFlowBase(a, tz), toRow }).count(args); },
  totals: async (args) => sumTotals(moneyFlowBase(args, await timezoneOf())),
};

export const money_flow: ReportDefinition = {
  id: 'money_flow', titleKey: title('money_flow'), group: 'money',
  access: (actor) => ['admin', 'chief_accountant', 'ip_accountant'].includes(actor.role), scope: moneyReportScope,
  columns: [col('legalEntity', 'text', { emptyKey: 'reports.noEntity' }), col('location', 'text', { emptyKey: 'reports.noLocation' }),
    col('section', 'status', { enumKey: 'reports.dds' }), col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [{ ...PERIOD, required: true }, LOCATION],
  query,
};
