// SQL-фрагмент отчёта «Разделка» (решение 8.2): строка — неотменённая разделка; норма — из снимка события `created`.
import { type SQL, sql } from 'drizzle-orm';
import { fromLocationSql } from '@/domain/ledger/access';
import { dayEndSql, inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type Id, type LocalDate, PRODUCTION_DOC_TYPES } from '@/domain/platform/types';
import { receivedUnitPriceSql, valuationPriceSql } from '@/domain/purchasing/prices';

type Period = { from?: LocalDate | null; to?: LocalDate | null };
type Filters = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});

/**
 * Колонки: row_id, sort_key (текстом: время новых первыми), document_id, number, created_at, location, raw_product, receipt_id,
 * receipt_number, raw_qty, raw_unit, parts_qty, waste_qty, waste_pct, norm_waste_pct, deviation, waste_value. Алиасы внутри — с префиксом ct_.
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
      ct_d.id::text AS document_id, ct_d.location_id::text AS location_id, ct_d.number, ct_d.created_at, ct_l.name AS location, ct_p.name AS raw_product,
      ct_r.id::text AS receipt_id, ct_r.number AS receipt_number,
      (ct_e.data -> 'cutting' ->> 'rawQty')::float8 AS raw_qty, ct_p.base_unit AS raw_unit, (ct_e.data -> 'cutting' ->> 'partsQty')::float8 AS parts_qty,
      (ct_e.data -> 'cutting' ->> 'wasteQty')::float8 AS waste_qty, (ct_e.data -> 'cutting' ->> 'wastePct')::float8 AS waste_pct,
      (ct_e.data -> 'cutting' ->> 'normWastePct')::float8 AS norm_waste_pct, (ct_e.data -> 'cutting' ->> 'deviation')::float8 AS deviation,
      round((ct_e.data -> 'cutting' ->> 'wasteQty')::numeric * (ct_e.data -> 'cutting' ->> 'rawPrice')::numeric)::float8 AS waste_value
    FROM documents ct_d JOIN locations ct_l ON ct_l.id = ct_d.location_id
    JOIN document_events ct_e ON ct_e.document_id = ct_d.id AND ct_e.kind = 'created'
    LEFT JOIN products ct_p ON ct_p.id = (ct_e.data -> 'cutting' ->> 'rawProductId')::uuid
    LEFT JOIN documents ct_r ON ct_r.id = ct_d.source_document_id
    WHERE ${sql.join(conds, sql` AND `)}`;
}

/**
 * «Производство» (решение 8.1): строка — цех, активный или с движениями в периоде. Колонки: row_id, sort_key, location, cex_kind,
 * output_value, transferred_value, written_off_value, shortage_value, waste_qty и waste_unit (единица сырья разделки; сырьё в разных единицах —
 * обе NULL: кг с шт не складываются), waste_value, loss_value, closing_value. Алиасы — pr_.
 * Выпуск — строки +1 разделки и выпуска по сохранённой себестоимости и `output` по цене оценки на момент документа; передано — приёмки
 * других точек из отгрузок цеха по `receivedUnitPriceSql`; потери — списано и недостача из `plusesMinusesSql` (его отдаёт отчёт, у модуля
 * reports — единственный источник плюсов и минусов) и отход разделки; остаток — Σ движений на конец периода × цена оценки на конец.
 * hiddenLocationIds — цеха, где у читающего скрыт учёт (`isBookHidden`, слепой подсчёт): их остаток — NULL, в итог не входит.
 */
export function productionReportSql(f: Filters, tz: string, plusesMinuses: SQL, hiddenLocationIds: readonly Id[] = []): SQL {
  const { from, to } = periodOf(f.period);
  const location = text(f.location);
  const product = text(f.product);
  const inPeriod = (at: SQL) => (from || to ? inLocalDaysSql(at, { from, to }, tz) : sql`true`);
  const byProduct = (expr: SQL) => (product ? sql`${expr} = ${product}::uuid` : sql`true`);
  const end = to ? dayEndSql(to, tz) : sql`now()`;
  const madeTypes = sql.join(PRODUCTION_DOC_TYPES.map((t) => sql`${t}`), sql`, `);
  const output = sql`SELECT round(sum(CASE WHEN pr_od.type = 'output' THEN pr_ol.qty * (${valuationPriceSql(sql`pr_ol.product_id`, sql`pr_od.created_at`)})
        ELSE pr_ol.qty * pr_ol.price_per_unit END))::float8 AS v
      FROM documents pr_od JOIN document_lines pr_ol ON pr_ol.document_id = pr_od.id AND pr_ol.revision = pr_od.current_revision
      WHERE pr_od.location_id = pr_l.id AND pr_od.status <> 'cancelled' AND ${inPeriod(sql`pr_od.created_at`)} AND ${byProduct(sql`pr_ol.product_id`)}
        AND (pr_od.type = 'output' OR (pr_od.type IN (${madeTypes}) AND pr_ol.direction = 1))`;
  // receivedUnitPriceSql требует алиасы r, rl, i — они живут только внутри этого подзапроса.
  const transferred = sql`SELECT ${fromLocationSql('i')} AS from_id, round(sum(rl.qty * ${receivedUnitPriceSql()}))::float8 AS v
      FROM documents r JOIN documents i ON i.id = r.source_document_id
      JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
      WHERE r.type = 'receipt' AND r.status <> 'cancelled' AND ${inPeriod(sql`r.created_at`)} AND ${byProduct(sql`rl.product_id`)}
      GROUP BY 1`;
  const losses = sql`SELECT pr_pm.location_id, sum(CASE WHEN pr_pm.source = 'write_off' AND pr_pm.value < 0 THEN -pr_pm.value ELSE 0 END)::float8 AS written_off,
        greatest(-sum(CASE WHEN pr_pm.source = 'inventory' THEN pr_pm.value ELSE 0 END), 0)::float8 AS shortage
      FROM (${plusesMinuses}) pr_pm GROUP BY pr_pm.location_id`;
  const waste = sql`SELECT pr_ct.location_id, (CASE WHEN count(DISTINCT pr_ct.raw_unit) <= 1 THEN sum(pr_ct.waste_qty) END)::float8 AS qty, sum(pr_ct.waste_value)::float8 AS v,
        CASE WHEN count(DISTINCT pr_ct.raw_unit) = 1 THEN min(pr_ct.raw_unit) END AS unit
      FROM (${cuttingReportSql({ period: f.period, location, product }, tz)}) pr_ct GROUP BY pr_ct.location_id`;
  const closing = sql`SELECT round(sum(pr_s.qty * (${valuationPriceSql(sql`pr_s.product_id`, end)})))::float8 AS v
      FROM (SELECT pr_sm.product_id, sum(pr_sm.qty_delta) AS qty FROM stock_movements pr_sm
        WHERE pr_sm.location_id = pr_l.id AND pr_sm.at < ${end} AND ${byProduct(sql`pr_sm.product_id`)}
        GROUP BY pr_sm.product_id HAVING sum(pr_sm.qty_delta) <> 0) pr_s`;
  const hidden = hiddenLocationIds.length === 0 ? sql`false` : sql`pr_l.id IN (${sql.join(hiddenLocationIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  return sql`SELECT pr_l.id::text AS row_id, pr_l.name || '|' || pr_l.id::text AS sort_key, pr_l.name AS location, pr_l.cex_kind,
      coalesce(pr_out.v, 0)::float8 AS output_value, coalesce(pr_tr.v, 0)::float8 AS transferred_value,
      coalesce(pr_ls.written_off, 0)::float8 AS written_off_value, coalesce(pr_ls.shortage, 0)::float8 AS shortage_value,
      (CASE WHEN pr_w.location_id IS NULL THEN 0 ELSE pr_w.qty END)::float8 AS waste_qty, pr_w.unit AS waste_unit, coalesce(pr_w.v, 0)::float8 AS waste_value,
      (coalesce(pr_ls.written_off, 0) + coalesce(pr_ls.shortage, 0) + coalesce(pr_w.v, 0))::float8 AS loss_value,
      (CASE WHEN ${hidden} THEN NULL ELSE coalesce(pr_cl.v, 0) END)::float8 AS closing_value
    FROM locations pr_l
    LEFT JOIN LATERAL (${output}) pr_out ON true
    LEFT JOIN (${transferred}) pr_tr ON pr_tr.from_id = pr_l.id
    LEFT JOIN (${losses}) pr_ls ON pr_ls.location_id = pr_l.id::text
    LEFT JOIN (${waste}) pr_w ON pr_w.location_id = pr_l.id::text
    LEFT JOIN LATERAL (${closing}) pr_cl ON true
    WHERE pr_l.type = 'cex' AND ${location ? sql`pr_l.id = ${location}::uuid` : sql`true`}
      AND (pr_l.is_active OR EXISTS (SELECT 1 FROM stock_movements pr_x WHERE pr_x.location_id = pr_l.id AND ${inPeriod(sql`pr_x.at`)}))`;
}
