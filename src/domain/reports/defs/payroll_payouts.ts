import { type SQL, sql } from 'drizzle-orm';
import { getSettings } from '@/domain/catalog';
import type { Settings } from '@/domain/catalog/types';
import { moneyReportScope } from './moneyPending';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery } from '../types';
import { col, filter, onlyRoles, PERIOD, title } from './common';
import { periodSql } from './requests';

const CHANNELS = ['cash', 'card'] as const;

/**
 * «История выплат зарплаты» (M-82): дата, сотрудник, вид, источник, ИП, сумма. Бухгалтер по ИП видит только банковские выплаты своих ИП —
 * то же правило, что у `listPayouts`; без своих ИП отчёт пуст.
 */
function base({ filters: f, scope, ctx }: QueryArgs, s: Settings): SQL {
  const isIp = ctx.actor.role === 'ip_accountant';
  const own = scope?.legalEntityIds ?? [];
  const ipFilter = isIp && (own.length === 0
    ? sql`false`
    : sql`p.channel = 'card' AND p.legal_entity_id IN (${sql.join(own.map((id) => sql`${id}::uuid`), sql`, `)})`);
  return sql`SELECT p.id::text AS row_id, to_char(p.created_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS sort_key, p.created_at, e.full_name, p.month,
      p.channel, p.source, le.name AS legal_entity, p.amount::float8 AS amount, p.status, p.signature_received_at, d.number AS doc_number
    FROM payroll_payouts p JOIN employees e ON e.id = p.employee_id
    LEFT JOIN legal_entities le ON le.id = p.legal_entity_id LEFT JOIN money_docs d ON d.id = p.money_doc_id
    ${where([
      ipFilter || undefined,
      periodSql(f, sql`p.created_at`, s),
      str(f.kind) && sql`p.channel = ${f.kind}`,
      str(f.status) && sql`p.status = ${f.status}`,
    ])}`;
}

const toRow = (r: Record<string, unknown>) => ({ id: r.row_id, date: iso(r.created_at), fullName: r.full_name, month: r.month, kind: r.channel, source: r.source,
  legalEntity: r.legal_entity ?? '', sum: num(r.amount), status: r.status, signed: r.signature_received_at ? iso(r.signature_received_at) : '', number: r.doc_number ?? '' });

const query: ReportQuery = {
  page: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow }).page(args); },
  count: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow }).count(args); },
};

export const payrollPayouts: ReportDefinition = {
  id: 'payroll_payouts', titleKey: title('payroll_payouts'), group: 'payroll', access: onlyRoles('admin', 'chief_accountant', 'ip_accountant'),
  scope: (actor) => moneyReportScope(actor),
  columns: [col('date', 'datetime'), col('fullName', 'text'), col('month', 'text'), col('kind', 'status', { enumKey: 'payroll.payout.kind' }),
    col('source', 'status', { enumKey: 'payroll.payout.source' }), col('legalEntity', 'text'), col('sum', 'money'), col('status', 'status', { enumKey: 'payroll.payout.status' }),
    col('signed', 'datetime')],
  filters: [PERIOD, filter('kind', 'status', { options: [...CHANNELS], enumKey: 'payroll.payout.kind' }),
    filter('status', 'status', { options: ['active', 'cancelled'], enumKey: 'payroll.payout.status' })],
  query,
};
