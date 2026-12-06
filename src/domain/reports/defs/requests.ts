import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { requestStatuses, type RequestStatusSnapshot } from '@/domain/movement/requests';
import { withTx } from '@/domain/platform';
import { REQUEST_STATUSES } from '@/domain/platform/types';
import { iso, num, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, statusFilter, title, unitCol } from './common';
import { newestFirst } from './purchases';

type DbRow = Record<string, unknown>;
const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/**
 * Предфильтр статуса в SQL, точный отбор — по строкам (requestStatuses). «Отменена» — только из колонки; «Закрыта» бывает и выведенной
 * (строки закрыли источники, последнюю купили позже — колонка не менялась), поэтому её ищем среди всех неотменённых.
 */
export function requestStatusSql(status: unknown, column: SQL): SQL | null {
  if (!str(status)) return null;
  if (status === 'cancelled') return sql`${column} = 'cancelled'`;
  return status === 'closed' ? sql`${column} <> 'cancelled'` : sql`${column} NOT IN ('closed', 'cancelled')`;
}
export const periodSql = (f: QueryArgs['filters'], column: SQL, s: Settings): SQL | null => {
  const period = range(f.period);
  return period && inLocalDaysSql(column, period, s.timezone);
};

/**
 * Отчёт о заявках, где статус берётся правилом movement (requestStatuses), а не колонкой requests.status: закупка закрывает задачу
 * вне movement. Фильтр по выводимому статусу отбирает строки после SQL — страница добирается пачками, пока не наберёт limit.
 */
export function requestStatusReport(spec: { base: (args: QueryArgs, s: Settings) => SQL; requestIdOf: (r: DbRow) => string;
  toRow: (r: DbRow, snap: RequestStatusSnapshot) => Row }): ReportQuery {
  return {
    async page({ after, limit, ...args }) {
      const s = await getSettings();
      const want = str(args.filters.status);
      const derived = want !== null && want !== 'cancelled';
      const rows: Row[] = [];
      const keys: [string, string][] = [];
      for (let cursor = after; ;) {
        const keyset = cursor ? sql`WHERE (q.sort_key, q.row_id) > (${cursor[0]}, ${cursor[1]})` : sql``;
        const batch = (await getDb().execute<DbRow>(sql`SELECT * FROM (${spec.base(args, s)}) q ${keyset} ORDER BY q.sort_key, q.row_id LIMIT ${limit}`)).rows;
        const snaps = await withTx((tx) => requestStatuses(tx, batch.map(spec.requestIdOf)));
        for (const r of batch) {
          const snap = snaps.get(spec.requestIdOf(r));
          if (!snap || (derived && snap.status !== want)) continue;
          rows.push(spec.toRow(r, snap));
          keys.push([String(r.sort_key), String(r.row_id)]);
          if (rows.length === limit) return { rows, keys };
        }
        if (batch.length < limit) return { rows, keys };
        const last = batch[batch.length - 1];
        cursor = [String(last.sort_key), String(last.row_id)];
      }
    },
    // Для отказа выгрузки: при фильтре по выводимому статусу — верхняя граница (все незакончившиеся заявки периода).
    async count(args) {
      const s = await getSettings();
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${spec.base(args, s)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
  };
}

function requestLinesBase({ filters: f }: QueryArgs, s: Settings): SQL {
  return sql`SELECT rl.id::text AS row_id, ${newestFirst(sql`r.created_at`)} || ':' || p.name AS sort_key, r.id::text AS request_id, r.number, r.created_at,
      l.name AS location, u.full_name AS author, CASE WHEN r.urgent THEN coalesce(r.urgent_reason, '') END AS urgent, r.needed_by::text AS needed_by, p.name AS product,
      p.base_unit AS unit, rl.qty::float8 AS qty, src.name AS source
    FROM request_lines rl JOIN requests r ON r.id = rl.request_id JOIN locations l ON l.id = r.location_id JOIN users u ON u.id = r.author_user_id
    JOIN products p ON p.id = rl.product_id LEFT JOIN locations src ON src.id = rl.source_location_id
    ${where([
      periodSql(f, sql`r.created_at`, s),
      str(f.location) && sql`r.location_id = ${f.location}::uuid`,
      str(f.product) && sql`rl.product_id = ${f.product}::uuid`,
      requestStatusSql(f.status, sql`r.status`),
    ])}`;
}

/** Заявки (§12) — строка на каждую строку заявки; источник пустой — «закупщик». */
export const requests: ReportDefinition = {
  id: 'requests', titleKey: title('requests'), access: adminOnly, scope: noScope,
  columns: [col('number', 'number'), col('date', 'datetime'), col('location', 'text'), col('author', 'text'), col('urgent', 'text'),
    col('neededBy', 'date'), col('status', 'status', { enumKey: 'common.requestStatus' }), col('product', 'text'), unitCol(), qtyCol('qty'), qtyCol('shipped'),
    col('source', 'text', { emptyKey: 'reports.value.purchaser' }), col('lineState', 'status', { enumKey: 'reports.lineState' })],
  filters: [PERIOD, LOCATION, PRODUCT, statusFilter(REQUEST_STATUSES, 'common.requestStatus')],
  query: requestStatusReport({
    base: requestLinesBase,
    requestIdOf: (r) => String(r.request_id),
    toRow: (r, snap) => ({ id: r.row_id, requestId: r.request_id, number: num(r.number), date: iso(r.created_at), location: r.location, author: r.author,
      urgent: r.urgent ?? null, neededBy: r.needed_by ?? null, status: snap.status, product: r.product, unit: r.unit, qty: num(r.qty), shipped: snap.lines[String(r.row_id)]?.doneQty ?? 0,
      source: r.source ?? null, lineState: snap.lines[String(r.row_id)]?.state ?? null }),
  }),
};
