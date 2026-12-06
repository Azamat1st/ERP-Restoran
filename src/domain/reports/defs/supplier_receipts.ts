import { type SQL, sql } from 'drizzle-orm';
import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import type { Settings } from '@/domain/catalog/types';
import { iso, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { col, LOCATION, PERIOD, SUPPLIER, title } from './common';
import { locationConditions, pointReportAccess, pointReportScope } from './locationScope';
import { settingsReport } from './purchases';
import { num, str } from '../queries/sql';

/**
 * Приёмки по поставщикам (U-46): сколько приёмок, строк и расхождений, когда была последняя. Денежных колонок нет.
 * Поставщик — у закупки, из которой выросла приёмка (`source_document_id`).
 */
function supplierBase(args: QueryArgs, s: Settings): SQL {
  const { period } = args.filters as { period?: { from?: string; to?: string } };
  return sql`SELECT (r.location_id::text || ':' || coalesce(i.supplier_id::text, '-')) AS row_id, (l.name || ':' || coalesce(sp.name, '')) AS sort_key,
      l.name AS location, sp.name AS supplier, count(*)::int AS receipts_count,
      coalesce(sum((SELECT count(*) FROM document_lines rl WHERE rl.document_id = r.id AND rl.revision = r.current_revision)), 0)::int AS lines_count,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM discrepancies ds WHERE ds.receipt_id = r.id AND ds.status <> 'superseded'
        AND ds.resolution IS DISTINCT FROM 'matched_after_recount' AND ds.resolution IS DISTINCT FROM 'within_tolerance'))::int AS discrepancy_count,
      max(r.created_at) AS last_at
    FROM documents r JOIN documents i ON i.id = r.source_document_id JOIN locations l ON l.id = r.location_id LEFT JOIN suppliers sp ON sp.id = i.supplier_id
    ${where([sql`r.type = 'receipt' AND r.status <> 'cancelled' AND r.status <> 'awaiting_invoice'`,
      period && inLocalDaysSql(sql`r.created_at`, period, s.timezone), ...locationConditions(args, sql`r.location_id`),
      str(args.filters.supplier) && sql`i.supplier_id = ${args.filters.supplier}::uuid`])}
    GROUP BY r.location_id, l.name, i.supplier_id, sp.name`;
}

export const supplier_receipts: ReportDefinition = {
  id: 'supplier_receipts', titleKey: title('supplier_receipts'), group: 'goods', access: pointReportAccess, scope: pointReportScope,
  columns: [col('location', 'text'), col('supplier', 'text'), col('receiptsCount', 'number'), col('linesCount', 'number'),
    col('discrepancyCount', 'number'), col('lastAt', 'datetime')],
  filters: [PERIOD, LOCATION, SUPPLIER],
  query: settingsReport({ base: supplierBase, toRow: (r): Row => ({ id: r.row_id, location: r.location, supplier: r.supplier, receiptsCount: num(r.receipts_count),
    linesCount: num(r.lines_count), discrepancyCount: num(r.discrepancy_count), lastAt: iso(r.last_at) }) }),
};
