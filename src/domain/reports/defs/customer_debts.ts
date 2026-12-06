// «Нам должны» (часть A2B, решение 22, история 19): позиции долга покупателей — отгрузки и поправки «+» с суммой, оплачено, остатком,
// сроком, датой гашения и просрочкой; переплата — строка «Аванс покупателя». По умолчанию — только с остатком (флаг движка без значения = нет). Правило гашения одно — `customerDebtsSql` модуля `sales`.
import { sql } from 'drizzle-orm';
import { localDateIn } from '@/domain/platform';
import { customerDebtsSql } from '@/domain/sales';
import { num, str, where } from '../queries/sql';
import type { ReportDefinition } from '../types';
import { adminOnly, bool, col, filter, noScope, SEARCH, title } from './common';
import { moneyQuery } from './moneySimple';
import { docLink } from './receipts';

const money = (id: string, extra: Record<string, unknown> = {}) => col(id, 'money', { moneyKind: 'finance', totals: true, ...extra });

export const customer_debts: ReportDefinition = {
  id: 'customer_debts', titleKey: title('customer_debts'), group: 'debts', access: adminOnly, scope: noScope,
  columns: [col('customer', 'text'), col('debtKind', 'status', { enumKey: 'reports.customerDebtKind' }), col('document', 'link', { emptyKey: 'reports.noNumber' }),
    col('acceptedOn', 'date'), col('dueDate', 'date'), money('amount'), money('paid', { labelKey: 'reports.col.customerPaid' }), money('remaining'),
    col('paidOn', 'date'), col('overdueDays', 'number'), bool('overdue')],
  filters: [SEARCH, filter('withClosed', 'flag'), filter('overdue', 'flag')],
  query: moneyQuery((args, tz) => {
    const search = str(args.filters.search);
    return sql`SELECT q.customer || ':' || coalesce(q.due_date::text, '9999-12-31') AS sort_key, q.*
      FROM (${customerDebtsSql({ today: localDateIn(args.ctx.now, tz) })}) q
      ${where([
        args.filters.withClosed !== true && sql`q.remaining <> 0`,
        args.filters.overdue === true && sql`q.overdue_days > 0`,
        search && sql`q.customer ILIKE ${`%${search}%`}`,
      ])}`;
  }, (r) => ({ id: r.row_id, customer: r.customer, debtKind: r.kind, document: docLink(r.document_id, r.number), acceptedOn: r.accepted_on ?? null,
    dueDate: r.due_date ?? null, amount: num(r.amount), paid: num(r.paid), remaining: num(r.remaining), paidOn: r.paid_on ?? null,
    overdueDays: Number(r.overdue_days), overdue: Number(r.overdue_days) > 0 }), ['amount', 'paid', 'remaining']),
};
