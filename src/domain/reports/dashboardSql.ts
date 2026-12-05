// SQL панели админов (§12 «Панель»). Только чтение; reports читает любые таблицы (правило границ 1).
import { SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import type { Id, LocalDate } from '@/domain/platform/types';
import { valuationPriceSql } from '@/domain/purchasing/prices';
import { AWAITING_RECEIPT_STATUSES, AWAITING_RECEIPT_TYPES } from './awaiting';
import { receivedUnitPriceSql } from './defs/received';

/** Срез панели: дни в поясе бизнеса, точка и товар — необязательные. */
export type Slice = { from: LocalDate; to: LocalDate; tz: string; locationId: Id | null; productId: Id | null; now: Date };
type Rows = Record<string, unknown>[];

const OPEN_ALERT_STATUSES = sql`('open', 'waiting_explanation')`;
const AWAITING_STATUSES = sql.join(AWAITING_RECEIPT_STATUSES.map((s) => sql`${s}`), sql`, `);
const AWAITING_TYPES = sql.join(AWAITING_RECEIPT_TYPES.map((s) => sql`${s}`), sql`, `);

const n = (v: unknown) => Number(v ?? 0);
const rows = async (q: SQL): Promise<Rows> => (await getDb().execute(q)).rows as Rows;
const and = (parts: readonly unknown[]) => sql.join(parts.filter((p): p is SQL => p instanceof SQL), sql` AND `);
const inDays = (col: SQL, s: { from: LocalDate; to: LocalDate; tz: string }) =>
  sql`(${col} AT TIME ZONE ${s.tz})::date BETWEEN ${s.from}::date AND ${s.to}::date`;
/** В документе есть строка товара (текущая версия). */
const hasProduct = (doc: SQL, productId: Id | null) => productId && sql`EXISTS (SELECT 1 FROM documents hd JOIN document_lines hl
  ON hl.document_id = hd.id AND hl.revision = hd.current_revision WHERE hd.id = ${doc} AND hl.product_id = ${productId}::uuid)`;
/** Конец последнего дня периода — момент в поясе бизнеса. */
const periodEnd = (s: Slice) => sql`((${s.to}::date + 1)::timestamp AT TIME ZONE ${s.tz})`;

/** Цены закупок товара до момента at для «Последней цены»: накладная заказа, иначе цена строки. */
const purchasePrices = (product: SQL, at: SQL) => sql`SELECT pl.qty, coalesce(inv.price, pl.price_per_unit) AS price, pd.created_at
  FROM documents pd JOIN document_lines pl ON pl.document_id = pd.id AND pl.revision = pd.current_revision
  LEFT JOIN LATERAL (SELECT ril.invoice_price AS price FROM receipt_invoice_lines ril JOIN receipt_invoices ri ON ri.id = ril.receipt_invoice_id
    JOIN documents rd ON rd.id = ri.receipt_id WHERE rd.source_document_id = pd.id AND ril.product_id = pl.product_id AND ril.invoice_price IS NOT NULL
    ORDER BY ri.created_at DESC LIMIT 1) inv ON pd.kind = 'supplier_order'
  WHERE pd.type = 'purchase' AND pd.status <> 'cancelled' AND pl.product_id = ${product} AND pd.created_at <= ${at}`;

const lastPrice = (product: SQL, at: SQL) =>
  sql`(SELECT pp.price FROM (${purchasePrices(product, at)}) pp WHERE pp.price IS NOT NULL ORDER BY pp.created_at DESC LIMIT 1)`;
/** Цена оценки строки без своей цены (отгрузка между точками) — правило §9 из purchasing, скалярным подзапросом. */
const valuation = (product: SQL, at: SQL) => sql`(${valuationPriceSql(product, at)})`;

/** Строки приёмок за дни; сумма — по правилу отчёта received (receivedUnitPriceSql): закупка, у отгрузок между точками — цена оценки. */
function receivedLines(s: Slice): SQL {
  return sql`SELECT r.id AS receipt_id, r.location_id, rl.product_id, (r.created_at AT TIME ZONE ${s.tz})::date::text AS day, rl.qty::float8 AS qty,
      rl.qty * ${receivedUnitPriceSql()} AS value
    FROM documents r JOIN documents i ON i.id = r.source_document_id
    JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
    WHERE ${and([sql`r.type = 'receipt' AND r.status <> 'cancelled'`, inDays(sql`r.created_at`, s),
      s.locationId && sql`r.location_id = ${s.locationId}::uuid`, s.productId && sql`rl.product_id = ${s.productId}::uuid`])}`;
}

/** Строки отгрузок за период по цене оценки; точка — откуда отгружено. Списания панель берёт из «Плюсов и минусов». */
function shippedLines(s: Slice): SQL {
  const from = sql`coalesce(d.from_location_id, d.location_id)`;
  return sql`SELECT ${from} AS location_id, dl.qty * ${valuation(sql`dl.product_id`, sql`d.created_at`)} AS value
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
    WHERE ${and([sql`d.type = 'transfer' AND d.status <> 'cancelled'`, inDays(sql`d.created_at`, s),
      s.locationId && sql`${from} = ${s.locationId}::uuid`, s.productId && sql`dl.product_id = ${s.productId}::uuid`])}`;
}

/** Открытые тревоги среза: точка тревоги; товар — у тревоги или в её документе. */
const openAlertsWhere = (s: Slice) => and([sql`a.status IN ${OPEN_ALERT_STATUSES}`, s.locationId && sql`a.location_id = ${s.locationId}::uuid`,
  s.productId && sql`(a.product_id = ${s.productId}::uuid OR ${hasProduct(sql`a.document_id`, s.productId)})`]);

export async function pendingAlertIds(s: Slice, limit: number): Promise<Id[]> {
  const r = await rows(sql`SELECT a.id::text AS id FROM alerts a WHERE ${openAlertsWhere(s)} ORDER BY a.created_at, a.id LIMIT ${limit}`);
  return r.map((x) => String(x.id));
}

/** Плитки, кроме минуса и плюса (их считает pluses_minuses) и «выполнил админ» (её считает журнал — countJournalRows). */
export async function tileCounts(s: Slice) {
  const purchaseLoc = sql`coalesce(d.to_location_id, d.location_id)`;
  const [r] = await rows(sql`SELECT
    (SELECT coalesce(sum(q.value), 0)::float8 FROM (${receivedLines(s)}) q) AS received_value,
    (SELECT count(DISTINCT q.receipt_id)::int FROM (${receivedLines(s)}) q) AS receipts_count,
    (SELECT count(*)::int FROM alerts a WHERE ${and([sql`a.type = 'price_growth'`, inDays(sql`a.created_at`, s),
      s.locationId && sql`a.location_id = ${s.locationId}::uuid`, s.productId && sql`a.product_id = ${s.productId}::uuid`])}) AS price_growth,
    (SELECT max((a.data->>'pct')::float8) FROM alerts a WHERE ${and([sql`a.type = 'price_growth'`, inDays(sql`a.created_at`, s),
      s.locationId && sql`a.location_id = ${s.locationId}::uuid`, s.productId && sql`a.product_id = ${s.productId}::uuid`])}) AS price_growth_max,
    (SELECT count(*)::int FROM alerts a WHERE ${openAlertsWhere(s)}) AS open_alerts,
    (SELECT floor(extract(epoch FROM (${s.now.toISOString()}::timestamptz - min(a.created_at))) / 60)::int FROM alerts a
      WHERE ${openAlertsWhere(s)}) AS oldest_open,
    (SELECT count(*)::int FROM documents d WHERE ${and([sql`d.type IN (${AWAITING_TYPES}) AND d.status IN (${AWAITING_STATUSES})`,
      s.locationId && sql`${purchaseLoc} = ${s.locationId}::uuid`, hasProduct(sql`d.id`, s.productId)])}) AS in_transit,
    (SELECT count(*)::int FROM documents d WHERE ${and([sql`d.type IN (${AWAITING_TYPES}) AND d.status IN (${AWAITING_STATUSES})`,
      sql`d.due_at < ${s.now.toISOString()}::timestamptz`, s.locationId && sql`${purchaseLoc} = ${s.locationId}::uuid`,
      hasProduct(sql`d.id`, s.productId)])}) AS overdue,
    ${purchaseFlags(s)},
    (SELECT count(*)::int FROM documents d WHERE ${and([sql`d.type = 'transfer' AND d.carrier_unsigned_reason IS NOT NULL`, inDays(sql`d.created_at`, s),
      s.locationId && sql`(coalesce(d.from_location_id, d.location_id) = ${s.locationId}::uuid OR d.to_location_id = ${s.locationId}::uuid)`,
      hasProduct(sql`d.id`, s.productId)])}) AS unsigned`);
  return {
    receivedValue: Math.round(n(r.received_value)), receiptsCount: n(r.receipts_count),
    priceGrowthCount: n(r.price_growth), priceGrowthMaxPct: r.price_growth_max === null ? null : Math.round(n(r.price_growth_max) * 10) / 10,
    openAlerts: n(r.open_alerts), oldestOpenMinutes: r.oldest_open === null ? null : n(r.oldest_open), inTransit: n(r.in_transit),
    overdue: n(r.overdue), withoutTask: n(r.without_task), withoutReceipt: n(r.without_receipt), photoFlagged: n(r.photo_flagged),
    unsignedShipments: n(r.unsigned),
  };
}

/** Закупки без задачи / без чека / «фото не с камеры?» — те же условия, что метки отчёта purchases (ссылка плитки ведёт туда). */
function purchaseFlags(s: Slice): SQL {
  const base = and([sql`d.type = 'purchase'`, inDays(sql`d.created_at`, s),
    s.locationId && sql`coalesce(d.to_location_id, d.location_id) = ${s.locationId}::uuid`, hasProduct(sql`d.id`, s.productId)]);
  return sql`(SELECT count(*) FILTER (WHERE d.without_task)::int FROM documents d WHERE ${base}) AS without_task,
    (SELECT count(*) FILTER (WHERE d.no_receipt)::int FROM documents d WHERE ${base}) AS without_receipt,
    (SELECT count(*) FILTER (WHERE d.photo_flag IN ('far', 'unknown'))::int FROM documents d WHERE ${base}) AS photo_flagged`;
}

export type LocationFigures = { locationId: Id; name: string; receivedValue: number; shippedValue: number;
  overdue: number; openAlerts: number };

/** «Точки за период» без минуса, плюса и списаний (их считает pluses_minuses). «Не принято вовремя» — входящие со сроком в периоде, принятые позже срока или до сих пор ждущие. */
export async function locationFigures(s: Slice): Promise<LocationFigures[]> {
  const dest = sql`coalesce(d.to_location_id, d.location_id)`;
  const firstReceipt = sql`(SELECT min(r.created_at) FROM documents r WHERE r.type = 'receipt' AND r.status <> 'cancelled' AND r.source_document_id = d.id)`;
  const r = await rows(sql`WITH
      rec AS (SELECT location_id, sum(value) AS v FROM (${receivedLines(s)}) q GROUP BY 1),
      shp AS (SELECT location_id, sum(value) AS v FROM (${shippedLines(s)}) q GROUP BY 1),
      late AS (SELECT ${dest} AS location_id, count(*) AS v FROM documents d WHERE ${and([sql`d.type IN (${AWAITING_TYPES}) AND d.status <> 'cancelled'`,
        sql`d.due_at IS NOT NULL`, inDays(sql`d.due_at`, s), s.locationId && sql`${dest} = ${s.locationId}::uuid`, hasProduct(sql`d.id`, s.productId),
        sql`coalesce(${firstReceipt} > d.due_at, d.due_at < ${s.now.toISOString()}::timestamptz)`])} GROUP BY 1),
      opn AS (SELECT a.location_id, count(*) AS v FROM alerts a WHERE ${openAlertsWhere(s)} AND a.location_id IS NOT NULL GROUP BY 1)
    SELECT l.id::text AS id, l.name, coalesce(rec.v, 0)::float8 AS rec, coalesce(shp.v, 0)::float8 AS shp,
      coalesce(late.v, 0)::int AS late, coalesce(opn.v, 0)::int AS opn
    FROM locations l LEFT JOIN rec ON rec.location_id = l.id LEFT JOIN shp ON shp.location_id = l.id
    LEFT JOIN late ON late.location_id = l.id LEFT JOIN opn ON opn.location_id = l.id
    WHERE ${s.locationId ? sql`l.id = ${s.locationId}::uuid` : sql`TRUE`} ORDER BY l.name`);
  return r.map((x) => ({ locationId: String(x.id), name: String(x.name), receivedValue: Math.round(n(x.rec)), shippedValue: Math.round(n(x.shp)),
    overdue: n(x.late), openAlerts: n(x.opn) }));
}

export type ProductFigures = { receivedQty: number; receivedValue: number; priceGrowthMaxPct: number | null; lastPrice: number | null };

/** Принято, макс. рост цены и последняя цена по выбранным товарам за период. */
export async function productFigures(s: Slice, productIds: Id[]): Promise<Map<Id, ProductFigures>> {
  if (productIds.length === 0) return new Map();
  const ids = sql.join(productIds.map((id) => sql`${id}::uuid`), sql`, `);
  const r = await rows(sql`SELECT p.id::text AS id,
      (SELECT coalesce(sum(q.qty), 0)::float8 FROM (${receivedLines(s)}) q WHERE q.product_id = p.id) AS qty,
      (SELECT coalesce(sum(q.value), 0)::float8 FROM (${receivedLines(s)}) q WHERE q.product_id = p.id) AS value,
      (SELECT max((a.data->>'pct')::float8) FROM alerts a WHERE ${and([sql`a.type = 'price_growth' AND a.product_id = p.id`, inDays(sql`a.created_at`, s),
        s.locationId && sql`a.location_id = ${s.locationId}::uuid`])}) AS pct,
      ${lastPrice(sql`p.id`, periodEnd(s))}::float8 AS last_price
    FROM products p WHERE p.id IN (${ids})`);
  return new Map(r.map((x) => [String(x.id), { receivedQty: n(x.qty), receivedValue: Math.round(n(x.value)),
    priceGrowthMaxPct: x.pct === null ? null : Math.round(n(x.pct) * 10) / 10, lastPrice: x.last_price === null ? null : Math.round(n(x.last_price)) }]));
}

/** Принято ₽ по дням (график). */
export async function receivedByDay(s: Slice): Promise<Map<LocalDate, number>> {
  const r = await rows(sql`SELECT q.day, coalesce(sum(q.value), 0)::float8 AS v FROM (${receivedLines(s)}) q GROUP BY q.day`);
  return new Map(r.map((x) => [String(x.day), Math.round(n(x.v))]));
}
