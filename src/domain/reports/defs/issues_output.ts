import { type SQL, sql } from 'drizzle-orm';
import type { Settings } from '@/domain/catalog/types';
import { iso, num, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';
import { newestFirst, settingsReport } from './purchases';
import { docLink } from './receipts';
import { periodSql } from './requests';

const LINE_NO_WIDTH = 4;
/** Метки строки (подписи reports.flag.*): §12 — «выполнил админ», «отменено». */
const FLAG_SQL: Record<string, SQL> = { byAdmin: sql`d.performed_by_admin`, cancelled: sql`d.status = 'cancelled'` };

/** Выдачи и выпуск — строка на строку текущей ревизии. Работник: у выдачи — подписавший PIN (шапка), у выпуска — кто делал (строка). */
function base({ filters: f }: QueryArgs, s: Settings): SQL {
  const flags = sql.join(Object.entries(FLAG_SQL).map(([id, cond]) => sql`CASE WHEN ${cond} THEN ${id} END`), sql`, `);
  return sql`SELECT dl.id::text AS row_id, ${newestFirst(sql`d.created_at`)} || ':' || lpad(dl.line_no::text, ${LINE_NO_WIDTH}, '0') AS sort_key,
      d.id::text AS document_id, d.created_at, d.type, d.number, l.name AS location, p.name AS product, p.base_unit AS unit, dl.qty::float8 AS qty,
      dl.pieces, CASE WHEN d.type = 'issue' THEN dw.full_name ELSE lw.full_name END AS worker, u.full_name AS recorded_by,
      array_remove(ARRAY[${flags}]::text[], NULL) AS flags
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision JOIN products p ON p.id = dl.product_id
    JOIN locations l ON l.id = d.location_id JOIN users u ON u.id = d.author_user_id
    LEFT JOIN workers dw ON dw.id = d.worker_id LEFT JOIN workers lw ON lw.id = dl.worker_id
    ${where([
      sql`d.type IN ('issue', 'output')`,
      periodSql(f, sql`d.created_at`, s),
      str(f.location) && sql`d.location_id = ${f.location}::uuid`,
      str(f.product) && sql`dl.product_id = ${f.product}::uuid`,
      str(f.docType) && sql`d.type = ${f.docType}`,
    ])}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, documentId: r.document_id, at: iso(r.created_at), location: r.location, docType: r.type,
  number: num(r.number), doc: docLink(r.document_id, r.number), product: r.product, unit: r.unit, qty: num(r.qty), pieces: num(r.pieces),
  worker: r.worker ?? null, recordedBy: r.recorded_by, flags: Array.isArray(r.flags) ? r.flags : [] });

/** Выдачи и выпуск (§12): номер — ссылка на документ; отменённые остаются с меткой. Денег нет; только админ. */
export const issues_output: ReportDefinition = {
  id: 'issues_output', titleKey: title('issues_output'), access: adminOnly, scope: noScope,
  columns: [col('at', 'datetime'), col('location', 'text'), col('docType', 'status', { enumKey: 'common.docType' }),
    col('doc', 'link', { labelKey: 'reports.col.number' }), col('product', 'text'), unitCol(), qtyCol('qty'), col('pieces', 'number'),
    col('worker', 'text'), col('recordedBy', 'text'), flagsCol()],
  filters: [PERIOD, LOCATION, PRODUCT, filter('docType', 'docType', { options: ['issue', 'output'], enumKey: 'common.docType' })],
  query: settingsReport({ base, toRow }),
};
