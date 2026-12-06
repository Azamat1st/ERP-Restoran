import { type SQL, sql } from 'drizzle-orm';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery } from '../types';
import { col, filter, onlyRoles, PERIOD, title } from './common';
import { periodSql } from './requests';
import { getSettings } from '@/domain/catalog';
import type { Settings } from '@/domain/catalog/types';

const STATUSES = ['issued', 'received', 'reported', 'checked', 'closed'] as const;
const NO_ONE = '00000000-0000-0000-0000-000000000000';

/**
 * Подотчёт: строка на выдачу — выдано, закуплено, возвращено, остаток (M-44). Закупщик видит только свои: фильтр по автору
 * стоит здесь, а не в движке, и без области у закупщика отчёт пуст.
 */
function base({ filters: f, scope, ctx }: QueryArgs, s: Settings): SQL {
  const authorId = scope?.authorUserId ?? (ctx.actor.role === 'purchaser' ? NO_ONE : null);
  const flowSum = (flows: string[], sign: number) => sql`coalesce(sum(m.amount_delta) FILTER (WHERE m.flow IN (${sql.join(flows.map((x) => sql`${x}`), sql`, `)})), 0) * ${sign}`;
  return sql`SELECT a.id::text AS row_id, to_char(a.issued_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS sort_key, a.issued_at, a.status, a.source,
      u.full_name AS purchaser, a.amount::float8 AS amount, t.spent::float8 AS spent, t.returned::float8 AS returned,
      (t.issued - t.spent - t.returned)::float8 AS balance, a.received_at, a.checked_at
    FROM advances a JOIN users u ON u.id = a.purchaser_user_id
    LEFT JOIN money_places mp ON mp.ref_key = 'advance:' || a.purchaser_user_id::text
    LEFT JOIN LATERAL (SELECT ${flowSum(['advance_issue'], 1)} AS issued, ${flowSum(['goods_payment', 'debt_payment', 'expense'], -1)} AS spent,
        ${flowSum(['advance_return'], -1)} AS returned
      FROM money_movements m WHERE m.place_id = mp.id AND m.at >= a.issued_at
        AND m.at < coalesce((SELECT min(n.issued_at) FROM advances n WHERE n.purchaser_user_id = a.purchaser_user_id AND n.issued_at > a.issued_at), 'infinity'::timestamptz)) t ON true
    ${where([
      authorId && sql`a.purchaser_user_id = ${authorId}::uuid`,
      periodSql(f, sql`a.issued_at`, s),
      str(f.status) && sql`a.status = ${f.status}`,
    ])}`;
}

const toRow = (r: Record<string, unknown>) => ({ id: r.row_id, date: iso(r.issued_at), purchaser: r.purchaser, issued: num(r.amount), spent: num(r.spent),
  returned: num(r.returned), balance: num(r.balance), status: r.status });

const query: ReportQuery = {
  page: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow }).page(args); },
  count: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow }).count(args); },
};

export const advances: ReportDefinition = {
  id: 'advances', titleKey: title('advances'), group: 'debts', access: onlyRoles('admin', 'chief_accountant', 'purchaser'),
  scope: (actor) => (actor.role === 'purchaser' ? { authorUserId: actor.userId } : null),
  columns: [col('date', 'datetime'), col('purchaser', 'text'), col('issued', 'money'), col('spent', 'money'), col('returned', 'money'), col('balance', 'money'),
    col('status', 'status', { enumKey: 'advances.status' })],
  filters: [PERIOD, filter('status', 'status', { options: [...STATUSES], enumKey: 'advances.status' })],
  query,
};
