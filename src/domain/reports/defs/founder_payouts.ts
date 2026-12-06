// «Выплаты учредителям» (M-63, M-64): документы `founder_payout` с получателем и статусом; «Выплачено» — только подтверждённые.
// Видят учредитель и гл. бухгалтер (M.3.11); остальные роли — нет (деньги). Итог — выплачено за выбранный период.
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { num, sqlReport, str } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, filter, noScope, title } from './common';
import { timezoneOf } from './incomeExpenseSql';

type Period = { from?: string | null; to?: string | null };

/** День выплаты: деловая дата, а у ещё не проведённой — день создания в поясе бизнеса. */
function base(args: QueryArgs, timezone: string): SQL {
  const day = sql`coalesce(d.business_date, (d.created_at AT TIME ZONE ${timezone})::date)`;
  const period = (args.filters.period && typeof args.filters.period === 'object' ? args.filters.period : {}) as Period;
  const conditions: SQL[] = [sql`d.type = 'founder_payout'`];
  if (str(period.from)) conditions.push(sql`${day} >= ${period.from}::date`);
  if (str(period.to)) conditions.push(sql`${day} <= ${period.to}::date`);
  return sql`SELECT d.id::text AS row_id, (to_char(${day}, 'YYYY-MM-DD') || ':' || lpad(d.number::text, 9, '0')) AS sort_key, d.number, to_char(${day}, 'YYYY-MM-DD') AS date,
      coalesce(u.full_name, '') AS payee, d.amount::float8 AS amount, (CASE WHEN d.status = 'done' THEN d.amount ELSE 0 END)::float8 AS paid, d.status
    FROM money_docs d LEFT JOIN users u ON u.id = d.counterparty_user_id WHERE ${sql.join(conditions, sql` AND `)}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, number: num(r.number) ?? 0, date: r.date, payee: r.payee, amount: num(r.amount) ?? 0, paid: num(r.paid) ?? 0, status: r.status });

const query: ReportQuery = {
  page: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow }).page(args); },
  count: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow }).count(args); },
  totals: async (args) => {
    const result = await getDb().execute<{ s: string | null }>(sql`SELECT coalesce(sum(q.paid), 0) AS s FROM (${base(args, await timezoneOf())}) q`);
    return { paid: num(result.rows[0]?.s) ?? 0 };
  },
};

export const founder_payouts: ReportDefinition = {
  id: 'founder_payouts', titleKey: title('founder_payouts'), group: 'money', access: adminOnly, scope: noScope,
  columns: [col('number', 'number'), col('date', 'date'), col('payee', 'text'), col('amount', 'money', { moneyKind: 'finance' }), col('paid', 'money', { moneyKind: 'finance', totals: true }),
    col('status', 'status', { enumKey: 'founders.ui.status' })],
  filters: [filter('period', 'period')],
  query,
};
