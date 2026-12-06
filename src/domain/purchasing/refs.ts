// Справочные данные проверок закупки: прошлая и средняя цена (§8), поиск дубля. Только чтение.
import { localDaySql, localDayTextSql } from '@/domain/platform/businessDaySql';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/domain/platform';
import type { Thresholds } from '@/domain/platform/defaults';
import type { Id, LocalDate } from '@/domain/platform/types';
import type { ParsedPurchase } from './schema';
import type { PriceRef } from './types';

type Rows = { rows: Record<string, unknown>[] };
const ids = (list: Id[]) => sql.join(list.map((id) => sql`${id}::uuid`), sql`, `);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Прошлая цена — последняя неотменённая закупка; средняя — взвешенная по количеству за окно товара (мясо 7 дней, товар 30). */
export async function priceRefs(tx: Tx, args: { productIds: Id[]; now: Date; thresholds: Thresholds; timezone: string;
  excludeDocumentId?: Id | null }): Promise<Record<Id, PriceRef>> {
  if (args.productIds.length === 0) return {};
  const now = args.now.toISOString();
  // Исправляемая закупка не сравнивается сама с собой.
  const exclude = args.excludeDocumentId ? sql`AND d.id <> ${args.excludeDocumentId}::uuid` : sql``;
  const windowStart = sql`${now}::timestamptz - make_interval(days => CASE WHEN is_meat THEN ${args.thresholds.priceGrowthMeatWindowDays}::int ELSE ${args.thresholds.priceGrowthGoodsWindowDays}::int END)`;
  const res = (await tx.execute(sql`
    WITH l AS (
      SELECT dl.product_id, dl.qty::float8 AS qty, dl.price_per_unit::float8 AS price, d.created_at, p.is_meat, s.name AS supplier_name
      FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
      JOIN products p ON p.id = dl.product_id LEFT JOIN suppliers s ON s.id = d.supplier_id
      WHERE d.type = 'purchase' AND d.status <> 'cancelled' AND dl.price_per_unit IS NOT NULL AND dl.product_id IN (${ids(args.productIds)}) ${exclude}
    )
    SELECT product_id::text AS product_id, (array_agg(price ORDER BY created_at DESC))[1] AS last_price, (array_agg(supplier_name ORDER BY created_at DESC))[1] AS last_supplier,
      ${localDayTextSql(sql`max(created_at)`, args.timezone)} AS last_date,
      sum(qty * price) FILTER (WHERE created_at >= ${windowStart}) / NULLIF(sum(qty) FILTER (WHERE created_at >= ${windowStart}), 0) AS avg_price
    FROM l GROUP BY product_id`)) as unknown as Rows;
  return Object.fromEntries(res.rows.map((r) => {
    const avg = n(r.avg_price);
    return [String(r.product_id), { lastPrice: n(r.last_price), lastDate: (r.last_date as LocalDate) ?? null, avgPrice: avg === null ? null : Math.round(avg),
      lastSupplierName: (r.last_supplier as string | null) ?? null }];
  }));
}

const normNumber = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const signature = (lines: { productId: Id; qty: number; price: number | null }[]) =>
  lines.map((l) => `${l.productId}:${Number(l.qty)}:${l.price ?? '-'}`).sort().join('|');

/** Дубль (§8): тот же поставщик и номер накладной за окно; без номера — дата ±N дней и тот же набор «товар, количество, цена». */
export async function findDuplicate(tx: Tx, args: { purchase: ParsedPurchase; baseQtys: number[]; now: Date; thresholds: Thresholds; timezone: string }):
  Promise<{ documentId: Id; number: number; date: LocalDate } | null> {
  const { purchase: p, thresholds: t, timezone: tz } = args;
  const now = args.now.toISOString();
  const head = sql`SELECT d.id::text AS id, d.number, ${localDayTextSql(sql`d.created_at`, tz)} AS date FROM documents d`;
  const base = sql`d.type = 'purchase' AND d.status <> 'cancelled' AND d.supplier_id = ${p.supplierId}::uuid`;
  if (p.invoiceNumber) {
    const res = (await tx.execute(sql`${head} WHERE ${base}
      AND d.created_at >= ${now}::timestamptz - make_interval(days => ${t.duplicateWindowDays}::int)
      AND lower(regexp_replace(coalesce(d.invoice_number, ''), '\\s', '', 'g')) = ${normNumber(p.invoiceNumber)}
      ORDER BY d.created_at DESC LIMIT 1`)) as unknown as Rows;
    const r = res.rows[0];
    return r ? { documentId: String(r.id), number: Number(r.number), date: String(r.date) } : null;
  }
  const res = (await tx.execute(sql`${head.append(sql` JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision`)}
    WHERE ${base} AND abs(${localDaySql(sql`d.created_at`, tz)} - ${localDaySql(sql`${now}::timestamptz`, tz)}) <= ${t.duplicateNoNumberDays}::int
    GROUP BY d.id ORDER BY d.created_at DESC`)) as unknown as Rows;
  if (res.rows.length === 0) return null;
  const mine = signature(p.lines.map((l, i) => ({ productId: l.productId, qty: args.baseQtys[i], price: l.pricePerUnit })));
  for (const r of res.rows) {
    const lines = (await tx.execute(sql`SELECT dl.product_id::text AS product_id, dl.qty::float8 AS qty, dl.price_per_unit::float8 AS price
      FROM document_lines dl JOIN documents d ON d.id = dl.document_id AND dl.revision = d.current_revision WHERE d.id = ${String(r.id)}::uuid`)) as unknown as Rows;
    const theirs = signature(lines.rows.map((l) => ({ productId: String(l.product_id), qty: Number(l.qty), price: n(l.price) })));
    if (theirs === mine) return { documentId: String(r.id), number: Number(r.number), date: String(r.date) };
  }
  return null;
}
