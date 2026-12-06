// «Аренда» (M-34): кто заплатил за месяц. «Оплачено» ставит только строка банковской выписки (источник `bank_line`); наличные в кассе
// аренду не закрывают — статья «Аренда (доход)» в кассе заблокирована.
import { type SQL, sql } from 'drizzle-orm';
import { num, sqlReport } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, filter, onlyRoles, title } from './common';
import { sumTotals, timezoneOf } from './incomeExpenseSql';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const RENT_STATUSES = ['paid', 'partial', 'unpaid'] as const;

/** Месяц фильтра `YYYY-MM`; по умолчанию — месяц сейчас в поясе бизнеса. */
function monthOf(args: QueryArgs, timezone: string): string {
  const picked = typeof args.filters.month === 'string' && MONTH_RE.test(args.filters.month) ? args.filters.month : null;
  return picked ?? new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit' }).format(args.ctx.now).slice(0, 7);
}

function base(args: QueryArgs, timezone: string): SQL {
  const month = monthOf(args, timezone);
  return sql`SELECT ia.id::text AS row_id, (coalesce(ia.tenant, '') || ':' || ia.id::text) AS sort_key, ${month}::text AS month, ia.tenant, ia.premises,
      coalesce(ia.expected_amount, 0)::float8 AS expected, coalesce(p.paid, 0)::float8 AS amount
    FROM income_articles ia
    LEFT JOIN LATERAL (SELECT sum(m.amount_delta) AS paid FROM money_movements m
      WHERE m.article_id = ia.id AND m.flow = 'other_income' AND m.source_kind = 'bank_line' AND m.reverses_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM money_movements mr WHERE mr.reverses_id = m.id)
        AND to_char(coalesce(m.business_date, (m.at AT TIME ZONE ${timezone})::date), 'YYYY-MM') = ${month}) p ON true
    WHERE ia.is_rent AND ia.is_active`;
}

const statusOf = (expected: number, paid: number): (typeof RENT_STATUSES)[number] => (paid <= 0 ? 'unpaid' : expected > 0 && paid < expected ? 'partial' : 'paid');

const toRow = (r: Record<string, unknown>): Row => {
  const expected = num(r.expected) ?? 0;
  const paid = num(r.amount) ?? 0;
  return { id: r.row_id, month: r.month, tenant: r.tenant ?? null, premises: r.premises ?? null, expected, amount: paid, status: statusOf(expected, paid) };
};

const query: ReportQuery = {
  page: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow }).page(args); },
  count: async (args) => { const tz = await timezoneOf(); return sqlReport({ base: (a) => base(a, tz), toRow }).count(args); },
  totals: async (args) => sumTotals(base(args, await timezoneOf())),
};

export const rent: ReportDefinition = {
  id: 'rent', titleKey: title('rent'), group: 'money', access: onlyRoles('admin', 'chief_accountant'), scope: () => null,
  columns: [col('month', 'text'), col('tenant', 'text', { emptyKey: 'incomes.noArticle' }), col('premises', 'text'), col('expected', 'money', { moneyKind: 'finance' }),
    col('amount', 'money', { moneyKind: 'finance', totals: true }), col('status', 'status', { enumKey: 'incomes.rentStatus' })],
  filters: [filter('month', 'text')],
  query,
};
