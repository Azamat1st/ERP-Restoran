import { inLocalDaysSql, localDayTextSql } from '@/domain/platform/businessDaySql';
import { sql } from 'drizzle-orm';
import { iso, num, str, where } from '../queries/sql';
import type { ReportDefinition } from '../types';
import { adminOr, col, noScope, PERIOD, PRODUCT, SUPPLIER, title } from './common';
import { newestFirst, settingsReport } from './purchases';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);
const pct = (ratio: ReturnType<typeof sql>) => sql`round(((${ratio}) - 1)::numeric * 100, 1)::float8`;

/** История цен (§12): цена закупки, рост к прошлой (по всем поставщикам) и к средней за окно товара. */
export const price_history: ReportDefinition = {
  id: 'price_history', titleKey: title('price_history'), access: adminOr('purchaser'), scope: noScope,
  columns: [col('product', 'text'), col('date', 'date'), col('supplier', 'text'), col('price', 'money'), col('vsPrevPct', 'percent'),
    col('vsAvgPct', 'percent'), col('document', 'link')],
  filters: [PERIOD, PRODUCT, SUPPLIER],
  query: settingsReport({
    base: ({ filters: f }, s) => {
      const period = range(f.period);
      const t = s.thresholds;
      return sql`
        WITH l AS (
          SELECT d.id, d.number, d.created_at, d.supplier_id, dl.line_no, dl.product_id, p.name AS product, p.is_meat, sp.name AS supplier,
            dl.price_per_unit::float8 AS price, dl.qty::float8 AS qty
          FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
          JOIN products p ON p.id = dl.product_id LEFT JOIN suppliers sp ON sp.id = d.supplier_id
          ${where([sql`d.type = 'purchase'`, sql`d.status <> 'cancelled'`, sql`dl.price_per_unit IS NOT NULL`,
            str(f.product) && sql`dl.product_id = ${f.product}::uuid`])}
        ), x AS (
          SELECT l.*, lag(price) OVER (PARTITION BY product_id ORDER BY created_at, line_no) AS prev_price,
            (SELECT sum(l2.qty * l2.price) / nullif(sum(l2.qty), 0) FROM l l2 WHERE l2.product_id = l.product_id AND l2.created_at < l.created_at
              AND l2.created_at >= l.created_at - make_interval(days => CASE WHEN l.is_meat THEN ${t.priceGrowthMeatWindowDays}::int
                ELSE ${t.priceGrowthGoodsWindowDays}::int END)) AS avg_price
          FROM l
        )
        SELECT x.id::text || ':' || x.line_no AS row_id, ${newestFirst(sql`x.created_at`)} AS sort_key, x.id::text AS document_id, x.number,
          x.product, x.supplier, x.price, ${localDayTextSql(sql`x.created_at`, s.timezone)} AS day, x.created_at,
          CASE WHEN x.prev_price > 0 THEN ${pct(sql`x.price / x.prev_price`)} END AS vs_prev, CASE WHEN x.avg_price > 0 THEN ${pct(sql`x.price / x.avg_price`)} END AS vs_avg
        FROM x ${where([
          period && inLocalDaysSql(sql`x.created_at`, period, s.timezone),
          str(f.supplier) && sql`x.supplier_id = ${f.supplier}::uuid`,
        ])}`;
    },
    toRow: (r) => ({ id: r.row_id, product: r.product, date: r.day, at: iso(r.created_at), supplier: r.supplier, price: num(r.price),
      vsPrevPct: num(r.vs_prev), vsAvgPct: num(r.vs_avg), document: { text: `№ ${num(r.number)}`, href: `/doc/${String(r.document_id)}` } }),
  }),
};
