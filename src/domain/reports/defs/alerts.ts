import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import type { Settings } from '@/domain/catalog/types';
import { ALERT_STATUSES } from '@/domain/platform/types';
import { iso, num, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, PRODUCT, statusFilter, title } from './common';
import { newestFirst, settingsReport } from './purchases';
import { docLink } from './receipts';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/** Тревоги за период: «открыта (ч)» — до решения или до сейчас; объяснение — последнее данное; решение — код действия (подписи reports.resolution). */
function alertsBase({ ctx, filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  const now = sql`${ctx.now.toISOString()}::timestamptz`;
  return sql`SELECT a.id::text AS row_id, ${newestFirst(sql`a.created_at`)} AS sort_key, a.type, a.created_at, l.name AS location,
      a.document_id, doc.number AS document_number, ru.full_name AS responsible,
      round((extract(epoch FROM (coalesce(a.resolved_at, ${now}) - a.created_at)) / 3600)::numeric, 1)::float8 AS open_hours,
      (SELECT e.text FROM alert_events e WHERE e.alert_id = a.id AND e.kind = 'explained' ORDER BY e.id DESC LIMIT 1) AS explanation,
      CASE WHEN a.resolved_at IS NOT NULL THEN a.resolved_action END AS resolution, rb.full_name AS resolved_by, a.resolved_at
    FROM alerts a LEFT JOIN locations l ON l.id = a.location_id LEFT JOIN documents doc ON doc.id = a.document_id
    LEFT JOIN users ru ON ru.id = a.responsible_user_id LEFT JOIN users rb ON rb.id = a.resolved_by
    ${where([
      period && inLocalDaysSql(sql`a.created_at`, period, s.timezone),
      str(f.location) && sql`a.location_id = ${f.location}::uuid`,
      str(f.product) && sql`a.product_id = ${f.product}::uuid`,
      str(f.status) && sql`a.status = ${f.status}`,
    ])}`;
}

/** Тревоги (§12): вид · создана · точка · документ · ответственный · открыта (ч) · объяснение · решение · кто и когда. */
export const alerts: ReportDefinition = {
  id: 'alerts', titleKey: title('alerts'), access: adminOnly, scope: noScope,
  columns: [col('alertType', 'status', { enumKey: 'alerts.type' }), col('createdAt', 'datetime'), col('location', 'text'), col('document', 'link'),
    col('responsible', 'text'), col('openHours', 'number'), col('explanation', 'text'), col('resolution', 'status', { enumKey: 'reports.resolution' }),
    col('resolvedBy', 'text'), col('resolvedAt', 'datetime')],
  filters: [PERIOD, LOCATION, PRODUCT, statusFilter(ALERT_STATUSES, 'common.alertStatus')],
  query: settingsReport({ base: alertsBase, toRow: (r) => ({ id: r.row_id, alertType: r.type, createdAt: iso(r.created_at), location: r.location,
    document: docLink(r.document_id, r.document_number), responsible: r.responsible, openHours: num(r.open_hours), explanation: r.explanation,
    resolution: r.resolution, resolvedBy: r.resolved_by, resolvedAt: iso(r.resolved_at) }) }),
};
