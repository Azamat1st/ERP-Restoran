// Цены для сверки (§9): цена строки закупки и цена оценки. Внутренние — в транзакции вызывающего модуля, только чтение.
import { sql } from 'drizzle-orm';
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

/**
 * Цена оценки (§9): средняя цена закупок товара за 30 дней до момента, взвешенная по количеству (у заказа поставщику —
 * цена по накладной, иначе согласованная; у прихода без заказа строки уже несут цену накладной); иначе последняя; иначе null.
 */
export async function getValuationPrice(tx: Tx, args: { productId: Id; at: Date }): Promise<Money | null> {
  const at = args.at.toISOString();
  const res = (await tx.execute(sql`
    WITH l AS (
      SELECT dl.qty::float8 AS qty, coalesce(inv.price, dl.price_per_unit)::float8 AS price, d.created_at
      FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
      LEFT JOIN LATERAL (
        SELECT ril.invoice_price AS price FROM receipt_invoice_lines ril
        JOIN receipt_invoices ri ON ri.id = ril.receipt_invoice_id JOIN documents r ON r.id = ri.receipt_id
        WHERE r.source_document_id = d.id AND ril.product_id = dl.product_id AND ril.invoice_price IS NOT NULL
        ORDER BY ri.created_at DESC LIMIT 1
      ) inv ON d.kind = 'supplier_order'
      WHERE d.type = 'purchase' AND d.status <> 'cancelled' AND dl.product_id = ${args.productId}::uuid AND d.created_at <= ${at}::timestamptz
    )
    SELECT (SELECT sum(qty * price) / nullif(sum(qty), 0) FROM l
              WHERE price IS NOT NULL AND created_at > ${at}::timestamptz - make_interval(days => ${VALUATION_WINDOW_DAYS}::int)) AS avg_price,
           (SELECT price FROM l WHERE price IS NOT NULL ORDER BY created_at DESC LIMIT 1) AS last_price`)) as unknown as Rows;
  const r = res.rows[0] ?? {};
  return money(r.avg_price) ?? money(r.last_price);
}
