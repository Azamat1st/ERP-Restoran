import { type SQL, sql } from 'drizzle-orm';
import { getSettings, translator } from '@/domain/catalog';
import type { Settings } from '@/domain/catalog/types';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title } from './common';
import { newestFirst } from './purchases';
import { docLink } from './receipts';
import { periodSql } from './requests';

const KINDS = ['write_off', 'return_warehouse', 'return_supplier'] as const;
const PHOTO_LABEL_LENGTH = 8;
/** Подписи кодов причин — у каждого вида свои (экраны таска 09 и 10). */
const REASON_KEYS: Record<string, string> = { write_off: 'movement.writeOff.reasonCodes', return_warehouse: 'movement.ship.reasonCodes',
  return_supplier: 'movement.supplierReturn.reasonCodes' };
const LINE_NO_WIDTH = 4;
/** Метки строки (подписи reports.flag.*): отменённые остаются в отчёте с меткой «отменено» — как в issues_output. */
const FLAG_SQL: Record<string, SQL> = { cancelled: sql`d.status = 'cancelled'` };

/**
 * Списания, возвраты на склад (отгрузка вида return) и возвраты поставщику — строка на строку текущей ревизии. Отменённые остаются
 * с меткой «отменено» (в остатке их нет). Точка — откуда списано или вернули; «кому» — склад или поставщик.
 */
function base({ filters: f }: QueryArgs, s: Settings): SQL {
  const flags = sql.join(Object.entries(FLAG_SQL).map(([id, cond]) => sql`CASE WHEN ${cond} THEN ${id} END`), sql`, `);
  return sql`SELECT * FROM (SELECT dl.id::text AS row_id, ${newestFirst(sql`d.created_at`)} || ':' || lpad(dl.line_no::text, ${LINE_NO_WIDTH}, '0') AS sort_key,
      d.id::text AS document_id, d.created_at, d.number,
      CASE WHEN d.type = 'write_off' THEN 'write_off' WHEN d.type = 'supplier_return' THEN 'return_supplier' ELSE 'return_warehouse' END AS kind,
      l.name AS location, coalesce(tl.name, sp.name) AS to_name, p.name AS product, p.base_unit AS unit, dl.qty::float8 AS qty,
      d.reason_code, d.reason_text, u.full_name AS author,
      (SELECT dp.file_id::text FROM document_photos dp WHERE dp.document_id = d.id ORDER BY dp.revision DESC, dp.file_id LIMIT 1) AS photo_file_id,
      array_remove(ARRAY[${flags}]::text[], NULL) AS flags
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision JOIN products p ON p.id = dl.product_id
    JOIN locations l ON l.id = coalesce(d.from_location_id, d.location_id) LEFT JOIN locations tl ON tl.id = d.to_location_id
    LEFT JOIN suppliers sp ON sp.id = d.supplier_id JOIN users u ON u.id = d.author_user_id
    ${where([
      sql`(d.type IN ('write_off', 'supplier_return') OR (d.type = 'transfer' AND d.kind = 'return'))`,
      periodSql(f, sql`d.created_at`, s),
      str(f.location) && sql`coalesce(d.from_location_id, d.location_id) = ${f.location}::uuid`,
      str(f.product) && sql`dl.product_id = ${f.product}::uuid`,
    ])}) q ${where([str(f.kind) && sql`q.kind = ${f.kind}`])}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, documentId: r.document_id, date: iso(r.created_at), number: num(r.number),
  doc: docLink(r.document_id, r.number), kind: r.kind, location: r.location, to: r.to_name ?? null, product: r.product, unit: r.unit, qty: num(r.qty),
  reason: null, _reason: { kind: String(r.kind), code: r.reason_code ?? null, text: r.reason_text ?? null }, author: r.author,
  photo: r.photo_file_id ? { text: String(r.photo_file_id).slice(0, PHOTO_LABEL_LENGTH), href: `/api/files/${r.photo_file_id}` } : null,
  flags: Array.isArray(r.flags) ? r.flags : [] });

/** Причина строкой на языке читателя: «Порча», «Другое: упало»; без кода — текст как есть. */
async function withReason(rows: Row[], { ctx }: QueryArgs): Promise<Row[]> {
  const t = await translator(ctx.actor.locale);
  return rows.map(({ _reason, ...row }) => {
    const r = _reason as { kind: string; code: string | null; text: string | null };
    const label = r.code ? t(`${REASON_KEYS[r.kind]}.${r.code}`) : null;
    return { ...row, reason: label && r.text ? `${label}: ${r.text}` : (label ?? r.text) };
  });
}

const query: ReportQuery = {
  page: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow, enrich: withReason }).page(args); },
  count: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => base(a, s), toRow }).count(args); },
};

/** Списания и возвраты (§12): номер — ссылка на документ, фото — ссылка на файл; отменённые — с меткой. Денег нет; только админ. */
export const write_offs_returns: ReportDefinition = {
  id: 'write_offs_returns', titleKey: title('write_offs_returns'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('doc', 'link', { labelKey: 'reports.col.number' }), col('kind', 'status', { enumKey: 'reports.writeOffKind' }),
    col('location', 'text'), col('to', 'text'), col('product', 'text'), qtyCol('qty'), col('reason', 'text'), col('photo', 'link'), col('author', 'text'), flagsCol()],
  filters: [PERIOD, LOCATION, PRODUCT, filter('kind', 'status', { options: [...KINDS], enumKey: 'reports.writeOffKind' })],
  query,
};
