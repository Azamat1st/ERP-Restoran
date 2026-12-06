// Остатки точек с остатком — склад, цех, Маркет (история 79, R75i): остаток = сумма движений по (точка, товар); строки и без движений, если задан минимум.
import { sql } from 'drizzle-orm';
import { STOCK_LOCATION_TYPES } from '@/domain/catalog/types';
import { contains, num, sqlReport, str, where } from './sql';

export const balancesQuery = sqlReport({
  base: ({ filters: f }) => {
    const loc = str(f.location);
    return sql`
      WITH mv AS (
        SELECT location_id, product_id, SUM(qty_delta) AS qty, SUM(pieces_delta) AS pieces FROM stock_movements
        ${where([loc && sql`location_id = ${loc}`])} GROUP BY location_id, product_id
      ), keys AS (
        SELECT location_id, product_id FROM mv
        UNION SELECT location_id, product_id FROM min_stock ${where([loc && sql`location_id = ${loc}`])}
      )
      SELECT k.location_id::text || ':' || k.product_id::text AS row_id, p.name AS sort_key,
        k.location_id::text AS location_id, k.product_id::text AS product_id, l.name AS location, p.name AS product, p.base_unit,
        p.has_pieces, COALESCE(mv.qty, 0) AS qty, COALESCE(mv.pieces, 0) AS pieces, ms.min_qty
      FROM keys k JOIN locations l ON l.id = k.location_id JOIN products p ON p.id = k.product_id
      LEFT JOIN mv ON mv.location_id = k.location_id AND mv.product_id = k.product_id
      LEFT JOIN min_stock ms ON ms.location_id = k.location_id AND ms.product_id = k.product_id
      ${where([
        sql`l.type IN (${sql.join(STOCK_LOCATION_TYPES.map((t) => sql`${t}`), sql`, `)})`,
        str(f.product) && sql`k.product_id = ${f.product}`,
        str(f.search) && sql`p.name ILIKE ${contains(String(f.search))}`,
      ])}`;
  },
  toRow: (r) => {
    const qty = num(r.qty) ?? 0;
    const minQty = num(r.min_qty);
    return { id: r.row_id, locationId: r.location_id, productId: r.product_id, location: r.location, product: r.product, unit: r.base_unit,
      qty, pieces: r.has_pieces ? (num(r.pieces) ?? 0) : null, minQty, belowMin: minQty !== null && qty < minQty, negative: qty < 0 };
  },
});
