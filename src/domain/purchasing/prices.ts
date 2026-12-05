// Цены для сверки (§9): цена строки закупки и цена оценки. Внутренние — в транзакции вызывающего модуля, только чтение.
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/domain/platform';
import type { Id, Money } from '@/domain/platform/types';

const VALUATION_WINDOW_DAYS = 30;
type Rows = { rows: Record<string, unknown>[] };
const money = (v: unknown): Money | null => (v === null || v === undefined ? null : Math.round(Number(v)));

/** Цена закупки для сверки: цена строки текущей версии; несколько строк товара — средняя, взвешенная по количеству. */
export async function getLinePrice(tx: Tx, args: { incomingDocumentId: Id; productId: Id }): Promise<Money | null> {
  const res = (await tx.execute(sql`
    SELECT coalesce(sum(dl.qty * dl.price_per_unit) / nullif(sum(dl.qty), 0), max(dl.price_per_unit))::float8 AS price
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
    WHERE d.id = ${args.incomingDocumentId}::uuid AND d.type = 'purchase' AND dl.product_id = ${args.productId}::uuid
      AND dl.price_per_unit IS NOT NULL`)) as unknown as Rows;
  return money(res.rows[0]?.price);
}

/** Строки закупок товара до момента at: цена — накладная заказа поставщику, иначе цена строки (у прихода без заказа — уже накладная). */
function valuationLines(productId: SQL, at: SQL): SQL {
  return sql`SELECT dl.qty::float8 AS qty, coalesce(inv.price, dl.price_per_unit)::float8 AS price, d.created_at
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
    LEFT JOIN LATERAL (
      SELECT ril.invoice_price AS price FROM receipt_invoice_lines ril
      JOIN receipt_invoices ri ON ri.id = ril.receipt_invoice_id JOIN documents r ON r.id = ri.receipt_id
      WHERE r.source_document_id = d.id AND ril.product_id = dl.product_id AND ril.invoice_price IS NOT NULL
      ORDER BY ri.created_at DESC LIMIT 1
    ) inv ON d.kind = 'supplier_order'
    WHERE d.type = 'purchase' AND d.status <> 'cancelled' AND dl.product_id = ${productId} AND d.created_at <= ${at}`;
}

/**
 * Цена оценки (§9) одним SQL-фрагментом: SELECT с одной строкой и колонкой price (float8, не округлена; null — закупок не было).
 * Для выборок по многим строкам — `LEFT JOIN LATERAL (${valuationPriceSql(sql`dl.product_id`, sql`d.created_at`)}) vp ON true`.
 * productIdExpr — uuid, atExpr — timestamptz. Единственное место правила: getValuationPrice и отчёты берут его.
 */
export function valuationPriceSql(productIdExpr: SQL, atExpr: SQL): SQL {
  return sql`SELECT coalesce(
      (SELECT sum(l.qty * l.price) / nullif(sum(l.qty), 0) FROM (${valuationLines(productIdExpr, atExpr)}) l
        WHERE l.price IS NOT NULL AND l.created_at > ${atExpr} - make_interval(days => ${VALUATION_WINDOW_DAYS}::int)),
      (SELECT l.price FROM (${valuationLines(productIdExpr, atExpr)}) l WHERE l.price IS NOT NULL ORDER BY l.created_at DESC LIMIT 1)
    )::float8 AS price`;
}

/**
 * Цена оценки (§9): средняя цена закупок товара за 30 дней до момента, взвешенная по количеству (у заказа поставщику —
 * цена по накладной, иначе согласованная; у прихода без заказа строки уже несут цену накладной); иначе последняя; иначе null.
 */
export async function getValuationPrice(tx: Tx, args: { productId: Id; at: Date }): Promise<Money | null> {
  const res = (await tx.execute(valuationPriceSql(sql`${args.productId}::uuid`, sql`${args.at.toISOString()}::timestamptz`))) as unknown as Rows;
  return money(res.rows[0]?.price);
}
