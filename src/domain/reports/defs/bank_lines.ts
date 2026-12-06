// «Банковские строки» (M.3.11): строки выписок с последним решением; бух. по ИП видит только свои ИП.
import { sql } from 'drizzle-orm';
import { BANK_LINE_STATUSES } from '@/db/schema/bank';
import { num, str, where } from '../queries/sql';
import { col, filter, onlyRoles, PERIOD, title } from './common';
import { moneyQuery, entityAuthorConditions } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

const STATUSES = BANK_LINE_STATUSES;

export const bank_lines: ReportDefinition = {
  id: 'bank_lines', titleKey: title('bank_lines'), group: 'money', access: onlyRoles('admin', 'chief_accountant', 'ip_accountant'), scope: moneyReportScope,
  columns: [col('businessDate', 'text'), col('legalEntity', 'text'), col('direction', 'status', { enumKey: 'reports.bankDirection' }), col('counterparty', 'text', { emptyKey: 'reports.noNumber' }),
    col('purpose', 'text'), col('amount', 'money', { moneyKind: 'finance', totals: true }), col('status', 'status', { enumKey: 'reports.bankStatus' })],
  filters: [PERIOD, filter('status', 'status', { options: STATUSES, enumKey: 'reports.bankStatus' })],
  query: moneyQuery((args) => {
    const period = args.filters.period as { from?: string | null; to?: string | null } | null;
    return sql`SELECT bl.id::text AS row_id, (bl.date || bl.id::text) AS sort_key, bl.date, le.name AS legal_entity, bl.direction, bl.counterparty_name,
        bl.purpose, (CASE WHEN bl.direction = 'out' THEN -bl.amount ELSE bl.amount END)::float8 AS amount, coalesce(d.status, 'to_sort') AS status
      FROM bank_lines bl JOIN legal_entities le ON le.id = bl.legal_entity_id
      LEFT JOIN LATERAL (SELECT status FROM bank_line_decisions x WHERE x.line_id = bl.id ORDER BY x.id DESC LIMIT 1) d ON true
      ${where([...entityAuthorConditions(args, sql`bl.legal_entity_id`, null),
        str(period?.from) && sql`bl.date >= ${period?.from}`, str(period?.to) && sql`bl.date <= ${period?.to}`,
        str(args.filters.status) && sql`coalesce(d.status, 'to_sort') = ${args.filters.status}`])}`;
  }, (r) => ({ id: r.row_id, businessDate: r.date, legalEntity: r.legal_entity, direction: r.direction, counterparty: r.counterparty_name ?? null,
    purpose: r.purpose ?? '', amount: num(r.amount), status: r.status }), ['amount']),
};
