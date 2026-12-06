// SQL-фрагмент отчёта «Разделка» (решение 8.2): строка — неотменённая разделка; норма — из снимка события `created`.
import { type SQL, sql } from 'drizzle-orm';
import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import type { LocalDate } from '@/domain/platform/types';

type Period = { from?: LocalDate | null; to?: LocalDate | null };
type Filters = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});

/**
 * Колонки: row_id, sort_key (текстом: время новых первыми), document_id, number, created_at, location, raw_product, receipt_id,
 * receipt_number, raw_qty, parts_qty, waste_qty, waste_pct, norm_waste_pct, deviation, waste_value. Алиасы внутри — с префиксом ct_.
 * Фильтры: period, location, product (сырьё). Стоимость отхода — отход × цена сырья из снимка (решение 4.6).
 */
export function cuttingReportSql(f: Filters, tz: string): SQL {
  const { from, to } = periodOf(f.period);
  const conds: SQL[] = [sql`ct_d.type = 'cutting'`, sql`ct_d.status <> 'cancelled'`];
  if (from || to) conds.push(inLocalDaysSql(sql`ct_d.created_at`, { from, to }, tz));
  const location = text(f.location);
  if (location) conds.push(sql`ct_d.location_id = ${location}::uuid`);
  const product = text(f.product);
  if (product) conds.push(sql`(ct_e.data -> 'cutting' ->> 'rawProductId') = ${product}`);
  return sql`SELECT ct_d.id::text AS row_id, lpad((9999999999999 - floor(extract(epoch FROM ct_d.created_at) * 1000))::bigint::text, 13, '0') || ':' || ct_d.id::text AS sort_key,
      ct_d.id::text AS document_id, ct_d.number, ct_d.created_at, ct_l.name AS location, ct_p.name AS raw_product,
      ct_r.id::text AS receipt_id, ct_r.number AS receipt_number,
      (ct_e.data -> 'cutting' ->> 'rawQty')::float8 AS raw_qty, (ct_e.data -> 'cutting' ->> 'partsQty')::float8 AS parts_qty,
      (ct_e.data -> 'cutting' ->> 'wasteQty')::float8 AS waste_qty, (ct_e.data -> 'cutting' ->> 'wastePct')::float8 AS waste_pct,
      (ct_e.data -> 'cutting' ->> 'normWastePct')::float8 AS norm_waste_pct, (ct_e.data -> 'cutting' ->> 'deviation')::float8 AS deviation,
      round((ct_e.data -> 'cutting' ->> 'wasteQty')::numeric * (ct_e.data -> 'cutting' ->> 'rawPrice')::numeric)::float8 AS waste_value
    FROM documents ct_d JOIN locations ct_l ON ct_l.id = ct_d.location_id
    JOIN document_events ct_e ON ct_e.document_id = ct_d.id AND ct_e.kind = 'created'
    LEFT JOIN products ct_p ON ct_p.id = (ct_e.data -> 'cutting' ->> 'rawProductId')::uuid
    LEFT JOIN documents ct_r ON ct_r.id = ct_d.source_document_id
    WHERE ${sql.join(conds, sql` AND `)}`;
}
