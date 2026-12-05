import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import type { Settings } from '@/domain/catalog/types';
import { DOC_STATUSES } from '@/domain/platform/types';
import { iso, num, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { adminOnly, bool, col, filter, LOCATION, noScope, PERIOD, statusFilter, title } from './common';
import { newestFirst, settingsReport } from './purchases';
import { docLink, yesNo } from './receipts';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);
/** «Без подписи грузчика» (§10): отгрузка с причиной «Грузчика нет». */
const UNSIGNED = filter('unsigned', 'flag', { labelKey: 'reports.flag.unsigned' });

/** Отгрузки и возвраты на склад: точка — откуда или куда; кто вёз — работник с PIN или текст. */
function transfersBase({ filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  const loc = str(f.location);
  return sql`SELECT d.id::text AS row_id, ${newestFirst(sql`d.created_at`)} AS sort_key, d.created_at, d.number, d.kind, fl.name AS from_name,
      tl.name AS to_name, d.status, cw.full_name AS carrier_worker, d.carrier_text, d.carrier_unsigned_reason IS NOT NULL AS unsigned,
      coalesce(d.reason_text, d.carrier_unsigned_reason) AS reason,
      (SELECT count(*) FROM document_lines dl WHERE dl.document_id = d.id AND dl.revision = d.current_revision)::int AS line_count
    FROM documents d LEFT JOIN locations fl ON fl.id = coalesce(d.from_location_id, d.location_id) LEFT JOIN locations tl ON tl.id = d.to_location_id
    LEFT JOIN workers cw ON cw.id = d.carrier_worker_id
    ${where([
      sql`d.type = 'transfer'`,
      period && inLocalDaysSql(sql`d.created_at`, period, s.timezone),
      loc && sql`(coalesce(d.from_location_id, d.location_id) = ${loc}::uuid OR d.to_location_id = ${loc}::uuid)`,
      str(f.status) && sql`d.status = ${f.status}`,
      f.unsigned === true && sql`d.carrier_unsigned_reason IS NOT NULL`,
    ])}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, documentId: r.row_id, date: iso(r.created_at), number: num(r.number),
  doc: docLink(r.row_id, r.number), kind: r.kind, from: r.from_name, to: r.to_name, lineCount: num(r.line_count),
  carrier: r.carrier_worker ? `${String(r.carrier_worker)} (PIN)` : (r.carrier_text ?? null), unsigned: yesNo(r.unsigned), status: r.status,
  reason: r.reason ?? null });

/** Отгрузки и возвраты (§12): номер — ссылка на документ; фильтр «без подписи грузчика» — для плитки панели. */
export const transfers: ReportDefinition = {
  id: 'transfers', titleKey: title('transfers'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('doc', 'link', { labelKey: 'reports.col.number' }), col('kind', 'status', { enumKey: 'common.docKind' }),
    col('from', 'text'), col('to', 'text'), col('lineCount', 'number'), col('carrier', 'text'), bool('unsigned'),
    col('status', 'status', { enumKey: 'common.docStatus' }), col('reason', 'text')],
  filters: [PERIOD, LOCATION, statusFilter(DOC_STATUSES, 'common.docStatus'), UNSIGNED],
  query: settingsReport({ base: transfersBase, toRow }),
};
