import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { OFFLINE_DELAY_MINUTES } from '@/domain/ledger/view';
import { DOC_STATUSES } from '@/domain/platform/types';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERIOD, PERSON, statusFilter, SUPPLIER, title } from './common';

/** Метки закупки (§12, подписи reports.flag.*) и их условия в SQL. */
const FLAG_SQL: Record<string, SQL> = {
  withoutTask: sql`d.without_task`,
  noReceipt: sql`d.no_receipt`,
  totalMismatch: sql`d.total_mismatch_reason IS NOT NULL`,
  photoNotCamera: sql`d.photo_flag IN ('far', 'unknown')`,
  duplicate: sql`EXISTS (SELECT 1 FROM alerts a WHERE a.document_id = d.id AND a.type = 'purchase_duplicate')`,
  offline: sql`(SELECT (e.data->>'clientSentAt')::timestamptz FROM document_events e WHERE e.document_id = d.id AND e.kind = 'created' LIMIT 1)
    - d.client_created_at > make_interval(mins => ${OFFLINE_DELAY_MINUTES}::int)`,
  byAdmin: sql`d.performed_by_admin`,
  cancelled: sql`d.status = 'cancelled'`,
  revised: sql`d.current_revision > 1`,
};
export const PURCHASE_FLAGS = Object.keys(FLAG_SQL);
const FLAG = filter('flag', 'status', { labelKey: 'reports.col.flags', options: PURCHASE_FLAGS, enumKey: 'reports.flag' });

/** Новые сверху: движок сортирует sort_key по возрастанию. */
export const newestFirst = (column: SQL) => sql`lpad((9999999999999 - floor(extract(epoch FROM ${column}) * 1000))::bigint::text, 13, '0')`;
const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);
export const localDay = (column: SQL, tz: string) => sql`(${column} AT TIME ZONE ${tz})::date`;

/** Запрос, которому нужны настройки (часовой пояс бизнеса, пороги). */
export function settingsReport(spec: { base: (args: QueryArgs, s: Settings) => SQL; toRow: (r: Record<string, unknown>) => Row; withTotals?: boolean }): ReportQuery {
  const q = async () => { const s = await getSettings(); return { s, report: sqlReport({ base: (a) => spec.base(a, s), toRow: spec.toRow }) }; };
  return {
    page: async (args) => (await q()).report.page(args),
    count: async (args) => (await q()).report.count(args),
    ...(spec.withTotals ? { totals: async (args: QueryArgs) => {
      const { s } = await q();
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.sum), 0)::float8 AS sum, sum(q.receipt_total)::float8 AS receipt_total FROM (${spec.base(args, s)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { sum: num(r.sum), receiptTotal: num(r.receipt_total) };
    } } : {}),
  };
}

/** Закупки по фильтрам; authorUserId — область «Мои закупки» (фильтр обязателен в самом запросе). */
export function purchasesBase({ filters: f, scope }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  const flag = str(f.flag);
  const lines = sql`FROM document_lines dl WHERE dl.document_id = d.id AND dl.revision = d.current_revision`;
  const flags = sql.join(Object.entries(FLAG_SQL).map(([id, cond]) => sql`CASE WHEN ${cond} THEN ${id} END`), sql`, `);
  return sql`
    SELECT d.id::text AS row_id, ${newestFirst(sql`d.created_at`)} AS sort_key, to_char(d.created_at AT TIME ZONE ${s.timezone}, 'YYYY-MM-DD') AS day,
      d.created_at, d.number, d.kind, u.full_name AS purchaser, sp.name AS supplier, l.name AS to_name, d.status, d.receipt_total::float8 AS receipt_total,
      (SELECT count(*) ${lines})::int AS line_count, (SELECT coalesce(sum(round(dl.qty * coalesce(dl.price_per_unit, 0))), 0) ${lines})::float8 AS sum,
      array_remove(ARRAY[${flags}]::text[], NULL) AS flags
    FROM documents d LEFT JOIN users u ON u.id = d.author_user_id LEFT JOIN suppliers sp ON sp.id = d.supplier_id
    LEFT JOIN locations l ON l.id = coalesce(d.to_location_id, d.location_id)
    ${where([
      sql`d.type = 'purchase'`,
      scope?.authorUserId && sql`d.author_user_id = ${scope.authorUserId}::uuid`,
      period && sql`${localDay(sql`d.created_at`, s.timezone)} BETWEEN ${period.from}::date AND ${period.to}::date`,
      str(f.location) && sql`coalesce(d.to_location_id, d.location_id) = ${f.location}::uuid`,
      str(f.supplier) && sql`d.supplier_id = ${f.supplier}::uuid`,
      str(f.person) && sql`d.author_user_id = ${f.person}::uuid`,
      str(f.status) && sql`d.status = ${f.status}`,
      flag && FLAG_SQL[flag] && FLAG_SQL[flag],
    ])}`;
}

export const purchaseRow = (dateAs: 'date' | 'datetime') => (r: Record<string, unknown>): Row => ({
  id: r.row_id, documentId: r.row_id, date: dateAs === 'date' ? r.day : iso(r.created_at), number: num(r.number), kind: r.kind, purchaser: r.purchaser,
  supplier: r.supplier, to: r.to_name, lineCount: num(r.line_count), sum: num(r.sum), receiptTotal: num(r.receipt_total), status: r.status,
  flags: Array.isArray(r.flags) ? r.flags : [],
});

/** Закупки (§12): все закупки с метками и фильтром по метке. */
export const purchases: ReportDefinition = {
  id: 'purchases', titleKey: title('purchases'), access: adminOnly, scope: noScope,
  columns: [col('date', 'date'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('purchaser', 'text'),
    col('supplier', 'text'), col('to', 'text'), col('lineCount', 'number'), col('sum', 'money', { totals: true }),
    col('receiptTotal', 'money', { totals: true }), col('status', 'status', { enumKey: 'common.docStatus' }), flagsCol()],
  filters: [PERIOD, LOCATION, SUPPLIER, PERSON, statusFilter(DOC_STATUSES, 'common.docStatus'), FLAG],
  query: settingsReport({ base: purchasesBase, toRow: purchaseRow('date'), withTotals: true }),
};
