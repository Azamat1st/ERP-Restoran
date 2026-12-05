import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import type { Settings } from '@/domain/catalog/types';
import { iso, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { adminOnly, bool, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';
import { newestFirst, settingsReport } from './purchases';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);
export const yesNo = (v: unknown) => String(Boolean(v));   // подписи reports.bool.true|false
export const docLink = (id: unknown, number: unknown) => (id ? { text: `№ ${String(number)}`, href: `/doc/${String(id)}` } : null);

/** Итог приёмки по последнему действующему расхождению: нет — сошлось; в допуске; сошлось после пересчёта; иначе — расхождение. */
const RESULT_SQL = sql`CASE WHEN r.status = 'awaiting_invoice' THEN NULL WHEN ds.id IS NULL OR ds.resolution = 'matched_after_recount' THEN 'match'
  WHEN ds.resolution = 'within_tolerance' THEN 'within_tolerance' ELSE 'discrepancy' END`;

function receiptsBase({ filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  return sql`SELECT * FROM (
    SELECT r.id::text AS row_id, ${newestFirst(sql`r.created_at`)} AS sort_key, r.created_at, l.name AS location, r.location_id, i.id AS incoming_id,
      i.number AS incoming_number, u.full_name AS received_by, ${RESULT_SQL} AS result, NOT coalesce(r.is_blind, true) AS not_blind,
      EXISTS (SELECT 1 FROM document_events e WHERE e.document_id = r.id AND e.kind = 'revised' AND e.data->>'recount' = 'true') AS recounted
    FROM documents r JOIN documents i ON i.id = r.source_document_id LEFT JOIN locations l ON l.id = r.location_id LEFT JOIN users u ON u.id = r.author_user_id
    LEFT JOIN LATERAL (SELECT d.id, d.resolution FROM discrepancies d WHERE d.receipt_id = r.id AND d.status <> 'superseded'
      ORDER BY d.created_at DESC LIMIT 1) ds ON true
    WHERE r.type = 'receipt' AND r.status <> 'cancelled'
      ${period ? sql`AND ${inLocalDaysSql(sql`r.created_at`, period, s.timezone)}` : sql``}) q
    ${where([str(f.location) && sql`q.location_id = ${f.location}::uuid`, str(f.status) && sql`q.result = ${f.status}`])}`;
}

/** Приёмки (§12): точка, входящий, кто принял, итог сверки, «не вслепую», был ли пересчёт. */
export const receipts: ReportDefinition = {
  id: 'receipts', titleKey: title('receipts'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('location', 'text'), col('incoming', 'link'), col('receivedBy', 'text'),
    col('result', 'status', { enumKey: 'reports.result' }), bool('notBlind'), bool('recounted')],
  filters: [PERIOD, LOCATION, statusFilter(['match', 'within_tolerance', 'discrepancy'], 'reports.result')],
  query: settingsReport({ base: receiptsBase, toRow: (r): Row => ({ id: r.row_id, date: iso(r.created_at), location: r.location,
    incoming: docLink(r.incoming_id, r.incoming_number), receivedBy: r.received_by, result: r.result, notBlind: yesNo(r.not_blind),
    recounted: yesNo(r.recounted) }) }),
};
