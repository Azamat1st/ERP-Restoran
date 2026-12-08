import { type SQL, sql } from 'drizzle-orm';
import { dayEndSql, dayStartSql, inLocalDaysSql } from '@/domain/platform/businessDaySql';
import type { Settings } from '@/domain/catalog/types';
import { PRODUCTION_DOC_TYPES } from '@/domain/platform/types';
import { withTx } from '@/domain/platform';
import { isBookHidden } from '@/domain/movement/pointStock';
import { sqlReport, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { getSettings } from '@/domain/catalog/settings';
import { col, LOCATION, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';
import { locationConditions, pointReportAccess, pointReportScope } from './locationScope';
import { num, str } from '../queries/sql';

type Period = { from?: string | null; to?: string | null };
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});

/**
 * Товар за день по точке (U-46): числа — суммы `stock_movements` по виду документа (правило `MOVEMENT_RULE`), без денег.
 * «На начало» — всё до первого дня периода, «на конец» — до конца последнего; остальные виды (выдача, возврат поставщику,
 * инвентаризация) собраны в «Прочее» со знаком, чтобы «конец = начало + пришло + выпущено − отгружено − списано + прочее».
 * Разделка и выпуск по рецепту (строки со знаком): движения по строкам прихода (`direction = 1`) — в «Выпущено», по строкам сырья — в «Прочее».
 * Корзину решает знак строки, а не движения: обратные движения отмены ложатся в ту же корзину и обнуляют её.
 */
function dailyBase(args: QueryArgs, s: Settings): SQL {
  const { from, to } = periodOf(args.filters.period);
  const inPeriod = inLocalDaysSql(sql`sm.at`, { from, to }, s.timezone);
  const typeIn = (types: readonly string[]) => sql`d.type IN (${sql.join(types.map((t) => sql`${t}`), sql`, `)})`;
  const sumWhere = (cond: SQL) => sql`sum(sm.qty_delta) FILTER (WHERE ${inPeriod} AND ${cond})`;
  const byType = (types: readonly string[]) => sumWhere(typeIn(types));
  const incomeLine = sql`EXISTS (SELECT 1 FROM document_lines ld_dl WHERE ld_dl.document_id = sm.document_id
    AND ld_dl.revision = sm.revision AND ld_dl.product_id = sm.product_id AND ld_dl.direction = 1)`;
  const produced = sumWhere(sql`(${typeIn(['output'])} OR (${typeIn(PRODUCTION_DOC_TYPES)} AND ${incomeLine}))`);
  const other = sumWhere(sql`(${typeIn(['issue', 'supplier_return', 'inventory'])} OR (${typeIn(PRODUCTION_DOC_TYPES)} AND NOT ${incomeLine}))`);
  const begin = from ? sql`coalesce(sum(sm.qty_delta) FILTER (WHERE sm.at < ${dayStartSql(from, s.timezone)}), 0)` : sql`0`;
  const end = to ? sql`coalesce(sum(sm.qty_delta) FILTER (WHERE sm.at < ${dayEndSql(to, s.timezone)}), 0)` : sql`NULL`;
  return sql`SELECT * FROM (
    SELECT (sm.location_id::text || ':' || sm.product_id::text) AS row_id, (l.name || ':' || p.name) AS sort_key, l.name AS location, p.name AS product,
      p.base_unit AS unit, ${begin}::float8 AS begin_qty, coalesce(${byType(['receipt'])}, 0)::float8 AS received_qty,
      coalesce(${produced}, 0)::float8 AS output_qty, (0 - coalesce(${byType(['transfer', 'sale'])}, 0))::float8 AS shipped_qty,
      (0 - coalesce(${byType(['write_off'])}, 0))::float8 AS written_off_qty,
      coalesce(${other}, 0)::float8 AS other_qty, ${end}::float8 AS end_qty,
      count(*) FILTER (WHERE ${inPeriod}) AS moves
    FROM stock_movements sm JOIN documents d ON d.id = sm.document_id JOIN locations l ON l.id = sm.location_id JOIN products p ON p.id = sm.product_id
    ${where([...locationConditions(args, sql`sm.location_id`), str(args.filters.product) && sql`sm.product_id = ${args.filters.product}::uuid`])}
    GROUP BY sm.location_id, l.name, sm.product_id, p.name, p.base_unit) q
    WHERE q.moves > 0 OR q.begin_qty <> 0`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, location: r.location, product: r.product, unit: r.unit, beginQty: num(r.begin_qty),
  receivedQty: num(r.received_qty), outputQty: num(r.output_qty), shippedQty: num(r.shipped_qty), writtenOffQty: num(r.written_off_qty),
  otherQty: num(r.other_qty), endQty: num(r.end_qty) });

/** Все количества строки: «на начало» и «на конец» и слагаемые — по слагаемым за период «с начала» учёт восстанавливается. */
const BOOK_QTY_BLANK = { beginQty: null, receivedQty: null, outputQty: null, shippedQty: null, writtenOffQty: null, otherQty: null, endQty: null };

/** Пока на точке идёт инвентаризация (`isBookHidden`), строка — товар без количеств, как на `/l/stock`: сервер их не отдаёт. */
async function hideBook(rows: Row[], { ctx }: QueryArgs): Promise<Row[]> {
  const locationIds = [...new Set(rows.map((r) => String(r.id).split(':')[0] ?? ''))];
  const hidden = new Set((await Promise.all(locationIds.map(async (id) => ((await withTx((tx) => isBookHidden(tx, ctx, id))) ? id : null)))).filter(Boolean));
  return rows.map((r) => (hidden.has(String(r.id).split(':')[0] ?? '') ? { ...r, ...BOOK_QTY_BLANK } : r));
}

export const location_daily: ReportDefinition = {
  id: 'location_daily', titleKey: title('location_daily'), group: 'goods', access: pointReportAccess, scope: pointReportScope,
  // Сначала сводка дня (пришло / выпущено / отгружено / списано), остатки на начало и конец — вторым блоком (G12).
  columns: [col('location', 'text'), col('product', 'text'), unitCol(), qtyCol('receivedQty'), qtyCol('outputQty'), qtyCol('shippedQty'),
    qtyCol('writtenOffQty'), qtyCol('otherQty'), qtyCol('beginQty'), qtyCol('endQty')],
  filters: [{ ...PERIOD, required: true }, LOCATION, PRODUCT],
  query: {
    page: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => dailyBase(a, s), toRow, enrich: hideBook }).page(args); },
    count: async (args) => { const s = await getSettings(); return sqlReport({ base: (a) => dailyBase(a, s), toRow }).count(args); },
  },
};
