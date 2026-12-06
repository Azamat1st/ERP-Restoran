// «Сверка эквайринга» (M.3.11, С13): последняя ревизия сверки по объекту и неделе — терминал, агрегатор, инкассация точки.
// Учредитель и гл. бухгалтер видят все; бухгалтер по ИП — сверки своих ИП, только смотрит. Пустой список ИП — ноль строк.
import { type SQL, sql } from 'drizzle-orm';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, filter, PERIOD, title } from './common';
import { moneyReportScope } from './moneyPending';

type Period = { from?: string | null; to?: string | null };
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});

function base(args: QueryArgs): SQL {
  const { from, to } = periodOf(args.filters.period);
  const entities = args.scope?.legalEntityIds;
  const kind = str(args.filters.kind);
  return sql`SELECT r.id::text AS row_id, (r.week_start || ':' || r.kind || ':' || r.subject_key) AS sort_key, r.week_start, r.kind,
      coalesce(l.name || ' · ' || coalesce(ct.recon_code, ''), da.name, el.name, '') AS subject, le.name AS entity,
      r.expected_gross::float8 AS expected_gross, r.commission::float8 AS commission, (r.expected_gross - r.commission)::float8 AS expected_net,
      r.received::float8 AS received, r.diff::float8 AS diff, r.within_tolerance AS within_tolerance
    FROM card_reconciliations r JOIN legal_entities le ON le.id = r.legal_entity_id
      LEFT JOIN card_terminals ct ON r.kind = 'terminal' AND r.subject_key = 'terminal:' || ct.id::text LEFT JOIN locations l ON l.id = ct.location_id
      LEFT JOIN delivery_aggregators da ON r.kind = 'aggregator' AND r.subject_key = 'aggregator:' || da.id::text
      LEFT JOIN locations el ON r.kind = 'encashment' AND el.id = r.location_id
    ${where([
      sql`r.revision = (SELECT max(x.revision) FROM card_reconciliations x WHERE x.subject_key = r.subject_key AND x.week_start = r.week_start)`,
      str(from) && sql`r.week_start >= ${from}`, str(to) && sql`r.week_start <= ${to}`, kind && sql`r.kind = ${kind}`,
      entities && (entities.length > 0 ? sql`r.legal_entity_id IN (${sql.join(entities.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`FALSE`),
    ])}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, weekStart: r.week_start, kind: r.kind, subject: r.subject, entity: r.entity,
  expectedGross: num(r.expected_gross), commission: num(r.commission), expectedNet: num(r.expected_net), received: num(r.received), diff: num(r.diff),
  status: Number(r.within_tolerance) === 1 ? 'within' : 'mismatch' });

const spec = { base, toRow };
const query: ReportQuery = {
  ...sqlReport(spec),
  totals: async (args) => {
    const { rows } = (await sqlReport(spec).page({ ...args, after: null, limit: 5000 }));
    const sum = (key: string) => rows.reduce((s, r) => s + Number(r[key] ?? 0), 0);
    return { expectedGross: sum('expectedGross'), commission: sum('commission'), expectedNet: sum('expectedNet'), received: sum('received'), diff: sum('diff') };
  },
};

export const cardReconciliation: ReportDefinition = {
  id: 'card_reconciliation', titleKey: title('card_reconciliation'), group: 'money',
  access: (actor) => ['admin', 'chief_accountant', 'ip_accountant'].includes(actor.role), scope: moneyReportScope,
  columns: [col('weekStart', 'text'), col('subject', 'text'), col('kind', 'status', { enumKey: 'bank.reconKind' }), col('entity', 'text'),
    col('expectedGross', 'money', { moneyKind: 'finance', totals: true }), col('commission', 'money', { moneyKind: 'finance', totals: true }),
    col('expectedNet', 'money', { moneyKind: 'finance', totals: true }), col('received', 'money', { moneyKind: 'finance', totals: true }),
    col('diff', 'money', { moneyKind: 'finance', totals: true }), col('status', 'status', { enumKey: 'bank.reconStatus' })],
  filters: [PERIOD, filter('kind', 'status', { default: null, options: ['terminal', 'aggregator', 'encashment'], enumKey: 'bank.reconKind' })],
  query,
};
