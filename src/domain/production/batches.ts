// Партии сырья мясного цеха (решения 4.2–4.4): партия = строка принятой приёмки сырья, отдельной таблицы нет.
import { type SQL, sql } from 'drizzle-orm';
import type { Location } from '@/domain/catalog/types';
import { catchFailure, getBalancesTx } from '@/domain/ledger';
import { seesMoney } from '@/domain/ledger/access';
import { isBookHidden, pointOf, pointOfType } from '@/domain/movement';
import { err, ok, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { getValuationPrice, receivedUnitPriceSql } from '@/domain/purchasing/prices';
import { EPS, round3 } from './common';
import type { OpenBatch } from './types';

type Rows<T> = { rows: T[] };
type BatchRow = { receipt_id: string; number: number; created_at: Date | string; supplier: string | null; product_id: string; product: string;
  received: number; cut: number; price: number | null };
const money = (v: unknown): Money | null => (v === null || v === undefined ? null : Math.round(Number(v)));

/** Сырьё для разделки (решение 4.2): товар в кг, мясо или с частями («Из какого сырья»). Алиас p — товар. */
export const rawProductSql = sql`p.base_unit = 'kg' AND (p.is_meat OR EXISTS (SELECT 1 FROM products pp WHERE pp.cut_from_product_id = p.id))`;

/**
 * Партии точки: принято по приёмке (текущая ревизия, не отменена) − разделано из неё (сырьевые строки неотменённых разделок
 * с источником — этой приёмкой). Цена — «цена единицы принятого» той же приёмки (одно правило с отчётом received). Новые первыми.
 */
function batchesSql(locationId: Id, extra: SQL): SQL {
  return sql`SELECT r.id::text AS receipt_id, r.number, r.created_at, coalesce(s.name, fl.name) AS supplier, rl.product_id::text AS product_id,
      p.name AS product, sum(rl.qty)::float8 AS received,
      coalesce((SELECT sum(cl.qty) FROM documents c JOIN document_lines cl ON cl.document_id = c.id AND cl.revision = c.current_revision
        WHERE c.type = 'cutting' AND c.status <> 'cancelled' AND c.source_document_id = r.id AND cl.product_id = rl.product_id AND cl.direction = -1), 0)::float8 AS cut,
      max(${receivedUnitPriceSql()})::float8 AS price
    FROM documents r JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
    JOIN products p ON p.id = rl.product_id LEFT JOIN documents i ON i.id = r.source_document_id
    LEFT JOIN suppliers s ON s.id = coalesce(r.supplier_id, i.supplier_id) LEFT JOIN locations fl ON fl.id = coalesce(r.from_location_id, i.from_location_id)
    WHERE r.type = 'receipt' AND r.status <> 'cancelled' AND r.location_id = ${locationId}::uuid AND ${rawProductSql} ${extra}
    GROUP BY r.id, r.number, r.created_at, s.name, fl.name, rl.product_id, p.name
    ORDER BY r.created_at DESC, r.number DESC`;
}

/** Партия под разделку: приёмка этой точки со строкой сырья; остаток без потолка (решение 4.5, п. 4). null — партии нет. */
export async function batchOf(tx: Tx, locationId: Id, receiptId: Id, productId: Id): Promise<{ remaining: number; price: Money | null } | null> {
  const res = (await tx.execute(batchesSql(locationId, sql`AND r.id = ${receiptId}::uuid AND rl.product_id = ${productId}::uuid`))) as unknown as Rows<BatchRow>;
  const row = res.rows[0];
  return row ? { remaining: round3(Number(row.received) - Number(row.cut)), price: money(row.price) } : null;
}

const iso = (v: Date | string) => (v instanceof Date ? v : new Date(v)).toISOString();

/** Строки партий для экрана (ревью 03): разделанные целиком отсекает SQL — выборка не растёт с историей приёмок. */
export async function openBatchRows(tx: Tx, locationId: Id): Promise<BatchRow[]> {
  const res = (await tx.execute(sql`SELECT * FROM (${batchesSql(locationId, sql``)}) ob
    WHERE ob.received - ob.cut > ${EPS} ORDER BY ob.created_at DESC, ob.number DESC`)) as unknown as Rows<BatchRow>;
  return res.rows;
}

/**
 * Открытые партии с FIFO-потолком (решение 4.4): от новых к старым остаток партии срезается так, чтобы сумма не превысила
 * остаток цеха по товару; излишек остатка над партиями — строка «Без партии» с ценой оценки на сейчас. Пока идёт подсчёт —
 * без потолка, без «Без партии» и без чисел остатка.
 */
async function openBatches(tx: Tx, ctx: Ctx, locationId: Id): Promise<OpenBatch[]> {
  const rows = await openBatchRows(tx, locationId);
  const withMoney = seesMoney(ctx.actor);
  const cost = (price: Money | null) => (withMoney ? { unitCost: price } : {});
  const batch = (r: BatchRow, remainingQty: number | null): OpenBatch => ({ receiptId: r.receipt_id, receiptNumber: Number(r.number),
    receivedAt: iso(r.created_at), supplierName: r.supplier, productId: r.product_id, productName: r.product, remainingQty, ...cost(money(r.price)) });
  if (await isBookHidden(tx, ctx, locationId)) {
    return rows.map((r) => batch(r, null));
  }
  const raws = (await tx.execute(sql`SELECT p.id::text AS id, p.name FROM products p WHERE ${rawProductSql} ORDER BY p.name`)) as unknown as Rows<{ id: string; name: string }>;
  const book = await getBalancesTx(tx, { locationId, productIds: raws.rows.map((p) => p.id) });
  const left = new Map(raws.rows.map((p) => [p.id, Math.max(0, book.get(p.id)?.qty ?? 0)]));
  const out: OpenBatch[] = [];
  for (const r of rows) {
    const capped = round3(Math.min(Number(r.received) - Number(r.cut), left.get(r.product_id) ?? 0));
    if (capped <= EPS) continue;
    left.set(r.product_id, round3((left.get(r.product_id) ?? 0) - capped));
    out.push(batch(r, capped));
  }
  for (const p of raws.rows) {
    const rest = left.get(p.id) ?? 0;
    if (rest <= EPS) continue;
    const price = withMoney ? await getValuationPrice(tx, { productId: p.id, at: ctx.now }) : null;
    out.push({ receiptId: null, receiptNumber: null, receivedAt: null, supplierName: null, productId: p.id, productName: p.name, remainingQty: rest, ...cost(price) });
  }
  return out;
}

/** Точка разделки: право cutting.create на выбранной точке, активный цех вида «мясной»; иначе null → FORBIDDEN. */
export async function meatCexOf(tx: Tx, ctx: Ctx): Promise<Location | null> {
  const at = pointOf(ctx, 'cutting.create');
  if (!at) return null;
  const loc = await pointOfType(tx, at, ['cex']);
  return loc?.cexKind === 'meat' ? loc : null;
}

/** Открытые партии мясного цеха (решение 4.4): точка — ctx.actingLocationId, право cutting.create. */
export async function listOpenBatches(ctx: Ctx): Promise<Result<OpenBatch[]>> {
  if (!pointOf(ctx, 'cutting.create')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const loc = await meatCexOf(tx, ctx);
    return loc ? ok(await openBatches(tx, ctx, loc.id)) : err('FORBIDDEN');
  }));
}
