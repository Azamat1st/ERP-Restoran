// Плюсы и минусы (§12 «откуда берутся»): одна SQL-выборка строк — для отчёта pluses_minuses и для панели (summarizePlusesMinuses).
// Склад и цех: расхождения при приёмке (±) · обычная инвентаризация (±) · списания (−).
// Ресторан и Маркет: расхождения при приёмке (±) · списания (−) · возвраты на склад и поставщику (−).
// «Начальные остатки» не входят; расхождения `superseded` не входят (D10). Сумма (§9): у расхождений — по цене, зафиксированной в строке;
// у списаний и возвратов цены в строке нет — количество × цена оценки на момент документа (valuationPriceSql — то же правило, что у сверки).
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Ctx, Id } from '@/domain/platform/types';
import { valuationPriceSql } from '@/domain/purchasing/prices';
import { newestFirst } from './defs/purchases';
import { where } from './queries/sql';

export const PM_SOURCES = ['receipt', 'inventory', 'write_off', 'return'] as const;
export type PmSource = (typeof PM_SOURCES)[number];
/** Решения по расхождению (discrepancies.resolution); подписи — reports.resolution.<код>. */
export const PM_RESOLUTIONS = ['supplier_claim', 'employee_fault', 'write_off', 'accept_surplus', 'accepted', 'within_tolerance',
  'matched_after_recount', 'surplus_accepted'] as const;

/** from / to — локальные даты 'YYYY-MM-DD' включительно (часовой пояс бизнеса). */
export type PmFilter = { from?: string | null; to?: string | null; locationId?: Id | null; productId?: Id | null;
  source?: string | null; resolution?: string | null };

export type PlusesMinusesSummary = {
  /** writtenOff — «Списано ₽»: только источник «списание», положительное число. */
  total: { plus: number; minus: number; writtenOff: number };
  byLocation: { locationId: Id; plus: number; minus: number; minusOutOfTolerance: number; writtenOff: number }[];
  /** По убыванию минуса; minusQty — недостача в единице товара (положительное число). */
  byProduct: { productId: Id; productName: string; unit: string; minus: number; minusQty: number; plus: number }[];
  byDay: { date: string; minus: number }[];
};

/** Границы периода моментами: условие идёт по индексу времени, а не по выражению от него. */
function periodBounds(column: SQL, f: PmFilter, tz: string): SQL[] {
  const out: SQL[] = [];
  if (f.from) out.push(sql`${column} >= (${f.from}::date::timestamp AT TIME ZONE ${tz})`);
  if (f.to) out.push(sql`${column} < ((${f.to}::date + 1)::timestamp AT TIME ZONE ${tz})`);
  return out;
}

/** Строки-источники без подписей: discrepancy_lines (приёмка, обычная инвентаризация склада и цеха) и строки списаний и возвратов. */
function sourceLines(f: PmFilter, tz: string): SQL {
  const discrepancyLines = sql`SELECT dl.id::text AS row_id, d.created_at AS at, d.location_id, d.source,
      CASE WHEN d.source = 'receipt' THEN d.incoming_document_id ELSE d.inventory_id END AS document_id, dl.product_id,
      dl.expected_qty::float8 AS expected, dl.received_qty::float8 AS actual, dl.diff_qty::float8 AS diff, dl.value::float8 AS value,
      dl.within_tolerance, d.resolution, d.resolved_by, d.resolved_at, (d.source = 'receipt' AND NOT d.is_blind) AS not_blind
    FROM discrepancies d JOIN discrepancy_lines dl ON dl.discrepancy_id = d.id JOIN locations l ON l.id = d.location_id
    LEFT JOIN documents inv ON inv.id = d.inventory_id
    ${where([
      sql`d.status <> 'superseded'`,
      sql`(dl.diff_qty <> 0 OR coalesce(dl.diff_pieces, 0) <> 0)`,
      sql`(d.source = 'receipt' OR (d.source = 'inventory' AND inv.kind = 'regular' AND l.type IN ('warehouse', 'cex')))`,
      ...periodBounds(sql`d.created_at`, f, tz),
      f.locationId && sql`d.location_id = ${f.locationId}::uuid`,
      f.productId && sql`dl.product_id = ${f.productId}::uuid`,
    ])}`;
  // Списания — у всех точек; возвраты на склад и поставщику — только у ресторана и Маркета. Точка документа — где событие или откуда (§7).
  const outgoingLines = sql`SELECT dl.id::text AS row_id, d.created_at AS at, d.location_id,
      CASE WHEN d.type = 'write_off' THEN 'write_off' ELSE 'return' END AS source, d.id AS document_id, dl.product_id,
      NULL::float8 AS expected, NULL::float8 AS actual, (-dl.qty)::float8 AS diff, (-round(dl.qty::numeric * round(vp.price::numeric)))::float8 AS value,
      false AS within_tolerance, NULL::text AS resolution, NULL::uuid AS resolved_by, NULL::timestamptz AS resolved_at, false AS not_blind
    FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision JOIN locations l ON l.id = d.location_id
    LEFT JOIN LATERAL (${valuationPriceSql(sql`dl.product_id`, sql`d.created_at`)}) vp ON true
    ${where([
      sql`d.status <> 'cancelled'`,
      sql`(d.type = 'write_off' OR (l.type IN ('restaurant', 'market') AND (d.type = 'supplier_return' OR (d.type = 'transfer' AND d.kind = 'return'))))`,
      ...periodBounds(sql`d.created_at`, f, tz),
      f.locationId && sql`d.location_id = ${f.locationId}::uuid`,
      f.productId && sql`dl.product_id = ${f.productId}::uuid`,
    ])}`;
  return sql`SELECT * FROM (${discrepancyLines} UNION ALL ${outgoingLines}) s
    ${where([f.source && sql`s.source = ${f.source}`, f.resolution && sql`s.resolution = ${f.resolution}`])}`;
}

/**
 * Строки отчёта с подписями: sort_key — точка, затем новые сверху; value — со знаком (минус отрицательный), null — у строки нет цены.
 * Единственный источник строк «плюсов и минусов» — отчёт и панель берут его, своих правил не пишут.
 */
export function plusesMinusesSql(f: PmFilter, tz: string): SQL {
  return sql`SELECT q.row_id, l.name || '|' || ${newestFirst(sql`q.at`)} AS sort_key, q.at, q.location_id::text AS location_id, l.name AS location,
      q.source, q.document_id::text AS document_id, doc.number AS document_number, q.product_id::text AS product_id, p.name AS product,
      p.base_unit AS unit, q.expected, q.actual, q.diff, q.value, q.within_tolerance, q.resolution, rb.full_name AS resolved_by, q.resolved_at, q.not_blind
    FROM (${sourceLines(f, tz)}) q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
    LEFT JOIN documents doc ON doc.id = q.document_id LEFT JOIN users rb ON rb.id = q.resolved_by`;
}

type GroupRow = { location_id: string; product_id: string; product_name: string; unit: string; day: string; out_of_tolerance: boolean;
  plus: number; minus: number; minus_qty: number; written_off: number };
const money = (v: unknown) => Math.round(Number(v ?? 0));
const QTY_SCALE = 1000;
const roundQty = (v: number) => Math.round(v * QTY_SCALE) / QTY_SCALE;

/**
 * Что красит точку на панели (§12 «минус вне допуска»): строки приёмки вне допуска (§9) и недостачи инвентаризации.
 * Списания и возвраты — осознанные операции с причиной и фото, допуска у них нет: в «Списано ₽», но не в красное.
 */
const OUT_OF_TOLERANCE = sql`(q.source = 'inventory' OR (q.source = 'receipt' AND NOT q.within_tolerance))`;

/** Итоги «плюсов и минусов» для панели: всего, по точкам (и минус вне допуска), по товарам, по дням. Права проверяет вызывающий. */
export async function summarizePlusesMinuses(ctx: Ctx, f: { from: string; to: string; locationId?: Id | null; productId?: Id | null }):
  Promise<PlusesMinusesSummary> {
  if (ctx.actor.role !== 'admin') throw new Error('summarizePlusesMinuses: admin only');
  const { timezone } = await getSettings();
  const res = await getDb().execute<GroupRow>(sql`SELECT q.location_id, q.product_id, q.product AS product_name, q.unit,
      (q.at AT TIME ZONE ${timezone})::date::text AS day, ${OUT_OF_TOLERANCE} AS out_of_tolerance,
      sum(CASE WHEN q.value > 0 THEN q.value ELSE 0 END)::float8 AS plus, sum(CASE WHEN q.value < 0 THEN -q.value ELSE 0 END)::float8 AS minus,
      sum(CASE WHEN q.diff < 0 THEN -q.diff ELSE 0 END)::float8 AS minus_qty,
      sum(CASE WHEN q.source = 'write_off' AND q.value < 0 THEN -q.value ELSE 0 END)::float8 AS written_off
    FROM (${plusesMinusesSql(f, timezone)}) q GROUP BY 1, 2, 3, 4, 5, 6`);
  return summarize(res.rows);
}

function summarize(rows: GroupRow[]): PlusesMinusesSummary {
  const byLocation = new Map<Id, PlusesMinusesSummary['byLocation'][number]>();
  const byProduct = new Map<Id, PlusesMinusesSummary['byProduct'][number]>();
  const byDay = new Map<string, number>();
  let plus = 0;
  let minus = 0;
  let writtenOff = 0;
  for (const r of rows) {
    const p = money(r.plus);
    const m = money(r.minus);
    const wo = money(r.written_off);
    plus += p;
    minus += m;
    writtenOff += wo;
    const loc = byLocation.get(r.location_id) ?? { locationId: r.location_id, plus: 0, minus: 0, minusOutOfTolerance: 0, writtenOff: 0 };
    byLocation.set(r.location_id, { ...loc, plus: loc.plus + p, minus: loc.minus + m,
      minusOutOfTolerance: loc.minusOutOfTolerance + (r.out_of_tolerance ? m : 0), writtenOff: loc.writtenOff + wo });
    const prod = byProduct.get(r.product_id) ?? { productId: r.product_id, productName: r.product_name, unit: r.unit, minus: 0, minusQty: 0, plus: 0 };
    byProduct.set(r.product_id, { ...prod, minus: prod.minus + m, plus: prod.plus + p, minusQty: roundQty(prod.minusQty + Number(r.minus_qty ?? 0)) });
    byDay.set(r.day, (byDay.get(r.day) ?? 0) + m);
  }
  return {
    total: { plus, minus, writtenOff },
    byLocation: [...byLocation.values()],
    byProduct: [...byProduct.values()].sort((a, b) => b.minus - a.minus || a.productName.localeCompare(b.productName)),
    byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, m]) => ({ date, minus: m })),
  };
}
