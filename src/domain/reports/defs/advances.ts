import { type SQL, sql } from 'drizzle-orm';
import { advanceTotalsSql } from '@/domain/payables';
import { translator } from '@/domain/catalog/translate';
import type { Actor } from '@/domain/platform/types';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { col, filter, onlyRoles, PERIOD, title } from './common';
import { periodSql } from './requests';
import { getSettings } from '@/domain/catalog';
import type { Settings } from '@/domain/catalog/types';

const STATUSES = ['issued', 'received', 'reported', 'checked', 'closed'] as const;
const NO_ONE = '00000000-0000-0000-0000-000000000000';

/**
 * Подотчёт: строка на выдачу — выдано, закуплено, возвращено, остаток (M-44) по связям с выдачей (решение 6 части C) и «N закупок».
 * Закупщик видит только свои: фильтр по автору стоит здесь, а не в движке, и без области у закупщика отчёт пуст.
 */
function base({ filters: f, scope, ctx }: QueryArgs, s: Settings): SQL {
  const authorId = scope?.authorUserId ?? (ctx.actor.role === 'purchaser' ? NO_ONE : null);
  return sql`SELECT a.id::text AS row_id, to_char(a.issued_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS sort_key, a.issued_at, a.status, a.source,
      u.full_name AS purchaser, a.amount::float8 AS amount, t.spent::float8 AS spent, t.returned::float8 AS returned,
      (t.issued - t.spent - t.returned)::float8 AS balance, t.purchases, a.received_at, a.checked_at
    FROM advances a JOIN users u ON u.id = a.purchaser_user_id
    LEFT JOIN LATERAL ${advanceTotalsSql(sql`a.id`)} t ON true
    ${where([
      authorId && sql`a.purchaser_user_id = ${authorId}::uuid`,
      periodSql(f, sql`a.issued_at`, s),
      str(f.status) && sql`a.status = ${f.status}`,
    ])}`;
}

/** «N закупок» → журнал закупок со скрытым фильтром по выдаче: закупщику — «Мои закупки», остальным — отчёт `purchases`. */
const purchasesHref = (actor: Actor, advanceId: string) => `${actor.role === 'purchaser' ? '/p/purchases' : '/a/reports/purchases'}?advance=${advanceId}`;

const toRow = (r: Record<string, unknown>) => ({ id: r.row_id, date: iso(r.issued_at), purchaser: r.purchaser, issued: num(r.amount), spent: num(r.spent),
  returned: num(r.returned), balance: num(r.balance), status: r.status, _purchases: num(r.purchases) });

/** Подпись ссылки на языке читателя: «3 закупки», «1 закупка»; закупок нет — пусто. */
async function withPurchaseLinks(rows: Row[], { ctx }: QueryArgs): Promise<Row[]> {
  const t = await translator(ctx.actor.locale);
  const plural = new Intl.PluralRules(ctx.actor.locale);
  return rows.map(({ _purchases, ...row }) => {
    const count = Number(_purchases ?? 0);
    const text = t(`advances.ui.purchasesCount.${plural.select(count)}`).replace('{count}', String(count));
    return { ...row, purchases: count > 0 ? { text, href: purchasesHref(ctx.actor, String(row.id)) } : null };
  });
}

const query: ReportQuery = {
  page: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow, enrich: withPurchaseLinks }).page(args); },
  count: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow }).count(args); },
};

export const advances: ReportDefinition = {
  id: 'advances', titleKey: title('advances'), group: 'debts', access: onlyRoles('admin', 'chief_accountant', 'purchaser'),
  scope: (actor) => (actor.role === 'purchaser' ? { authorUserId: actor.userId } : null),
  columns: [col('date', 'datetime'), col('purchaser', 'text'), col('issued', 'money'), col('spent', 'money'), col('returned', 'money'), col('balance', 'money'),
    col('status', 'status', { enumKey: 'advances.status' }), col('purchases', 'link')],
  filters: [PERIOD, filter('status', 'status', { options: [...STATUSES], enumKey: 'advances.status' })],
  query,
};
