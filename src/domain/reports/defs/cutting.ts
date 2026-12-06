import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog';
import { cuttingReportSql } from '@/domain/production';
import { iso, num, sqlReport } from '../queries/sql';
import type { ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';
import { docLink } from './receipts';

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, documentId: r.document_id, at: iso(r.created_at), doc: docLink(r.document_id, r.number),
  location: r.location, rawProduct: r.raw_product, batch: r.receipt_id ? docLink(r.receipt_id, r.receipt_number) : null, unit: 'kg',
  rawQty: num(r.raw_qty), partsQty: num(r.parts_qty), wasteQty: num(r.waste_qty), wastePct: num(r.waste_pct), normWastePct: num(r.norm_waste_pct),
  deviation: num(r.deviation), wasteValue: num(r.waste_value) });

/** Строки — фрагмент модуля production в поясе бизнеса; итоги — суммы тех же строк (кг и стоимость отхода). */
async function base() {
  const tz = (await getSettings()).timezone;
  return { tz, report: sqlReport({ base: (a) => cuttingReportSql(a.filters, tz), toRow }) };
}
const query: ReportQuery = {
  page: async (args) => (await base()).report.page(args),
  count: async (args) => (await base()).report.count(args),
  totals: async (args) => {
    const { tz } = await base();
    const res = await getDb().execute(sql`SELECT sum(q.raw_qty)::float8 AS raw_qty, sum(q.parts_qty)::float8 AS parts_qty,
      sum(q.waste_qty)::float8 AS waste_qty, sum(q.waste_value)::float8 AS waste_value FROM (${cuttingReportSql(args.filters, tz)}) q`);
    const r = (res.rows as Record<string, unknown>[])[0] ?? {};
    return { unit: 'kg', rawQty: num(r.raw_qty), partsQty: num(r.parts_qty), wasteQty: num(r.waste_qty), wasteValue: num(r.waste_value) };
  },
};

/** «Разделка» (R06, решение 8.2): строка — неотменённая разделка, цех — колонкой (строки по точке, R03). Учредитель и гл. бухгалтер. */
export const cutting: ReportDefinition = {
  id: 'cutting', titleKey: title('cutting'), group: 'goods', access: adminOnly, scope: noScope,
  columns: [col('at', 'datetime'), col('doc', 'link', { labelKey: 'reports.col.number' }), col('location', 'text'), col('rawProduct', 'text'), unitCol(),
    col('batch', 'link'), { ...qtyCol('rawQty'), totals: true }, { ...qtyCol('partsQty'), totals: true }, { ...qtyCol('wasteQty'), totals: true }, col('wastePct', 'number'), col('normWastePct', 'number'),
    col('deviation', 'number'), col('wasteValue', 'money', { totals: true })],
  filters: [PERIOD, LOCATION, PRODUCT],
  query,
};
