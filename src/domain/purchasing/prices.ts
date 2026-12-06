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

/**
 * Строки закупок товара до момента at: цена — накладная заказа поставщику, иначе цена строки (у прихода без заказа — уже накладная).
 * Все алиасы внутри — с префиксом vp_: выражения productId и at приходят из внешнего запроса (`dl.product_id`, `d.created_at`),
 * и короткий алиас внутри (d, dl, r) молча перекрыл бы их — фильтр по товару перестал бы работать (таск 12, слепая приёмка).
 */
function valuationLines(productId: SQL, at: SQL): SQL {
  return sql`SELECT vp_dl.qty::float8 AS qty, coalesce(vp_inv.price, vp_dl.price_per_unit)::float8 AS price, vp_d.created_at
    FROM documents vp_d JOIN document_lines vp_dl ON vp_dl.document_id = vp_d.id AND vp_dl.revision = vp_d.current_revision
    LEFT JOIN LATERAL (
      SELECT vp_ril.invoice_price AS price FROM receipt_invoice_lines vp_ril
      JOIN receipt_invoices vp_ri ON vp_ri.id = vp_ril.receipt_invoice_id JOIN documents vp_r ON vp_r.id = vp_ri.receipt_id
      WHERE vp_r.source_document_id = vp_d.id AND vp_ril.product_id = vp_dl.product_id AND vp_ril.invoice_price IS NOT NULL
      ORDER BY vp_ri.created_at DESC LIMIT 1
    ) vp_inv ON vp_d.kind = 'supplier_order'
    WHERE vp_d.type = 'purchase' AND vp_d.status <> 'cancelled' AND vp_dl.product_id = ${productId} AND vp_d.created_at <= ${at}`;
}

/**
 * Последняя цена закупки товара до момента at (накладная заказа, иначе цена строки) одним SQL-фрагментом: SELECT с одной строкой
 * и колонкой price (float8; null — закупок не было). Скалярно — `(${lastPurchasePriceSql(sql`p.id`, at)})`. Алиасы — vp_, как у оценки.
 * Единственное место правила «последняя цена»: панель и цена оценки берут его.
 */
export function lastPurchasePriceSql(productIdExpr: SQL, atExpr: SQL): SQL {
  return sql`SELECT vp_l.price FROM (${valuationLines(productIdExpr, atExpr)}) vp_l
    WHERE vp_l.price IS NOT NULL ORDER BY vp_l.created_at DESC LIMIT 1`;
}

/**
 * Цена оценки (§9) одним SQL-фрагментом: SELECT с одной строкой и колонкой price (float8, не округлена; null — закупок не было).
 * Для выборок по многим строкам — `LEFT JOIN LATERAL (${valuationPriceSql(sql`dl.product_id`, sql`d.created_at`)}) vp ON true`.
 * productIdExpr — uuid, atExpr — timestamptz. Единственное место правила: getValuationPrice и отчёты берут его.
 * Внутренние алиасы — только vp_*: внешние выражения не перекрываются (не называйте так алиасы внешнего запроса).
 */
export function valuationPriceSql(productIdExpr: SQL, atExpr: SQL): SQL {
  return sql`SELECT coalesce(
      (SELECT sum(vp_l.qty * vp_l.price) / nullif(sum(vp_l.qty), 0) FROM (${valuationLines(productIdExpr, atExpr)}) vp_l
        WHERE vp_l.price IS NOT NULL AND vp_l.created_at > ${atExpr} - make_interval(days => ${VALUATION_WINDOW_DAYS}::int)),
      (${lastPurchasePriceSql(productIdExpr, atExpr)})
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

/**
 * Цена единицы принятого (§9, §12) — одно правило для отчёта received, «Принято ₽» панели и цены партии цеха: цена закупки (накладная приёмки,
 * иначе цена строки закупки); у отгрузок между точками цены закупки нет — цена оценки на момент приёмки (§9 «для отгрузок»);
 * нет и её — пусто, учёт только в количестве. Алиасы: r — приёмка, i — входящий документ, rl — строка приёмки.
 */
export function receivedUnitPriceSql(): SQL {
  return sql`coalesce(
      (SELECT ril.invoice_price FROM receipt_invoice_lines ril JOIN receipt_invoices ri ON ri.id = ril.receipt_invoice_id
        WHERE ri.receipt_id = r.id AND ril.product_id = rl.product_id AND ril.invoice_price IS NOT NULL ORDER BY ri.created_at DESC LIMIT 1),
      (SELECT sum(il.qty * il.price_per_unit) / nullif(sum(il.qty), 0) FROM document_lines il
        WHERE il.document_id = i.id AND il.revision = i.current_revision AND il.product_id = rl.product_id AND i.type = 'purchase'),
      (${valuationPriceSql(sql`rl.product_id`, sql`r.created_at`)}))`;
}
