import { type SQL, sql } from 'drizzle-orm';
import type { Settings } from '@/domain/catalog/types';
import { REQUEST_STATUSES } from '@/domain/platform/types';
import { iso, num, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOr, bool, col, ownLocationScope, PERIOD, statusFilter, title } from './common';
import { newestFirst } from './purchases';
import { yesNo } from './receipts';
import { periodSql, requestStatusReport, requestStatusSql } from './requests';

/** Без точки — пусто: чужие заявки не уходят ни при каком сбое области. */
const NOWHERE = '00000000-0000-0000-0000-000000000000';

/** D09: точка сотрудника из области сервера; у админа — точка «Работать за точку» (без неё — пусто). */
const pointOf = ({ ctx, scope }: QueryArgs) => scope?.locationId ?? (ctx.actor.role === 'admin' ? ctx.actingLocationId : null) ?? NOWHERE;

function myRequestsBase(args: QueryArgs, s: Settings): SQL {
  const f = args.filters;
  return sql`SELECT r.id::text AS row_id, ${newestFirst(sql`r.created_at`)} AS sort_key, r.number, r.created_at, r.urgent,
      (SELECT count(*) FROM request_lines rl WHERE rl.request_id = r.id)::int AS line_count,
      coalesce((SELECT max(e.at) FROM entity_events e WHERE e.entity = 'request' AND e.entity_id = r.id), r.created_at) AS updated_at
    FROM requests r
    ${where([
      sql`r.location_id = ${pointOf(args)}::uuid`,
      periodSql(f, sql`r.created_at`, s),
      requestStatusSql(f.status, sql`r.status`),
    ])}`;
}

/** Мои заявки (§12, D09): заявки своей точки — автор и тот, кто его подменяет; статус и «отгружено или куплено / всего» — правилом movement. */
export const my_requests: ReportDefinition = {
  id: 'my_requests', titleKey: title('my_requests'), access: adminOr('point_manager', 'cex_receiver', 'warehouse_receiver'), scope: ownLocationScope,
  // Отчёт точки: админ открывает его через «Работать за точку», в его списке отчётов его нет.
  listed: (actor) => actor.role !== 'admin',
  columns: [col('number', 'number'), col('date', 'datetime'), col('lineCount', 'number'), bool('urgent'),
    col('status', 'status', { enumKey: 'common.requestStatus' }), col('progress', 'text'), col('updatedAt', 'datetime')],
  filters: [PERIOD, statusFilter(REQUEST_STATUSES, 'common.requestStatus')],
  query: requestStatusReport({
    base: myRequestsBase,
    requestIdOf: (r) => String(r.row_id),
    toRow: (r, snap) => ({ id: r.row_id, requestId: r.row_id, number: num(r.number), date: iso(r.created_at), lineCount: num(r.line_count),
      urgent: yesNo(r.urgent), status: snap.status, progress: `${snap.doneLines} / ${snap.totalLines}`, updatedAt: iso(r.updated_at) }),
  }),
};
