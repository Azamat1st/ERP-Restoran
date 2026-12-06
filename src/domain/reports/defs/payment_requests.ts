// «Заявки на оплату» (M.3.11): статус, получатель, сумма, срок; бух. по ИП — свои ИП, управляющий — своя точка, закупщик — свои заявки.
import { sql } from 'drizzle-orm';
import { num, str, where } from '../queries/sql';
import { col, filter, PERIOD, title } from './common';
import { locationConditions } from './locationScope';
import { entityAuthorConditions, moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

const STATUSES = ['submitted', 'checked', 'approved', 'sent', 'paid', 'rejected', 'returned', 'cancelled'] as const;
const ROLES = ['admin', 'chief_accountant', 'ip_accountant', 'point_manager', 'purchaser'];

export const payment_requests: ReportDefinition = {
  id: 'payment_requests', titleKey: title('payment_requests'), group: 'debts', access: (actor) => ROLES.includes(actor.role), scope: moneyReportScope,
  columns: [col('number', 'text'), col('dueDate', 'text'), col('payee', 'text'), col('legalEntity', 'text'), col('location', 'text', { emptyKey: 'reports.noLocation' }),
    col('amount', 'money', { moneyKind: 'finance', totals: true }), col('status', 'status', { enumKey: 'reports.requestStatus' })],
  filters: [PERIOD, filter('status', 'status', { options: STATUSES, enumKey: 'reports.requestStatus' })],
  query: moneyQuery((args) => {
    const period = args.filters.period as { from?: string | null; to?: string | null } | null;
    return sql`SELECT r.id::text AS row_id, (r.due_date || r.number) AS sort_key, r.number, r.due_date, r.payee_name, le.name AS legal_entity, l.name AS location,
        r.amount::float8 AS amount, r.status
      FROM payment_requests r JOIN legal_entities le ON le.id = r.legal_entity_id LEFT JOIN locations l ON l.id = r.location_id
      ${where([...entityAuthorConditions(args, sql`r.legal_entity_id`, sql`r.author_user_id`), ...locationConditions(args, sql`r.location_id`),
        str(period?.from) && sql`r.due_date >= ${period?.from}`, str(period?.to) && sql`r.due_date <= ${period?.to}`,
        str(args.filters.status) && sql`r.status = ${args.filters.status}`])}`;
  }, (r) => ({ id: r.row_id, number: r.number, dueDate: r.due_date, payee: r.payee_name, legalEntity: r.legal_entity, location: r.location ?? null,
    amount: num(r.amount), status: r.status }), ['amount']),
};
