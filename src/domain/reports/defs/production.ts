import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog';
import { isBookHidden } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { productionReportSql } from '@/domain/production';
import { plusesMinusesSql } from '../plusesMinuses';
import { num, sqlReport } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';

const MONEY_COLUMNS = ['outputValue', 'transferredValue', 'writtenOffValue', 'shortageValue', 'wasteValue', 'lossValue', 'closingValue'] as const;
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const periodOf = (v: unknown) => (v && typeof v === 'object' ? (v as { from?: string | null; to?: string | null }) : {});

/** Единица — сырья разделки цеха (у отходов), а не «кг» всем: цех без разделки — без единицы, сырьё в разных единицах — ни единицы, ни количества. */
const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, location: r.location, cexKind: r.cex_kind, unit: text(r.waste_unit),
  outputValue: num(r.output_value), transferredValue: num(r.transferred_value), writtenOffValue: num(r.written_off_value),
  shortageValue: num(r.shortage_value), wasteQty: num(r.waste_qty), wasteValue: num(r.waste_value), lossValue: num(r.loss_value),
  closingValue: num(r.closing_value) });

/** Закон «Слепой подсчёт»: цеха, где у читающего скрыт учёт (`isBookHidden`), — их остаток на конец пуст на экране, в итоге и в xlsx. */
async function hiddenCexIds(ctx: Ctx): Promise<string[]> {
  return withTx(async (tx) => {
    const res = await tx.execute(sql`SELECT id::text AS id FROM locations WHERE type = 'cex'`);
    const hidden: string[] = [];
    for (const { id } of res.rows as { id: string }[]) if (await isBookHidden(tx, ctx, id)) hidden.push(id);
    return hidden;
  });
}

/** Строки — фрагмент модуля production в поясе бизнеса; списано и недостача — из единственного источника `plusesMinusesSql`. */
async function baseSql(args: QueryArgs) {
  const tz = (await getSettings()).timezone;
  const f = args.filters;
  const { from, to } = periodOf(f.period);
  return productionReportSql(f, tz, plusesMinusesSql({ from, to, locationId: text(f.location), productId: text(f.product) }, tz), await hiddenCexIds(args.ctx));
}
const withBase = async (args: QueryArgs) => {
  const base = await baseSql(args);
  return sqlReport({ base: () => base, toRow });
};
const query: ReportQuery = {
  page: async (args) => (await withBase(args)).page(args),
  count: async (args) => (await withBase(args)).count(args),
  totals: async (args) => {
    const res = await getDb().execute(sql`SELECT sum(q.output_value)::float8 AS output_value, sum(q.transferred_value)::float8 AS transferred_value,
      sum(q.written_off_value)::float8 AS written_off_value, sum(q.shortage_value)::float8 AS shortage_value,
      (CASE WHEN count(DISTINCT q.waste_unit) <= 1 AND count(*) = count(q.waste_qty) THEN sum(q.waste_qty) END)::float8 AS waste_qty,
      sum(q.waste_value)::float8 AS waste_value, sum(q.loss_value)::float8 AS loss_value, sum(q.closing_value)::float8 AS closing_value,
      CASE WHEN count(DISTINCT q.waste_unit) = 1 AND count(*) = count(q.waste_qty) THEN min(q.waste_unit) END AS waste_unit
      FROM (${await baseSql(args)}) q`);
    const r = (res.rows as Record<string, unknown>[])[0] ?? {};
    const row = toRow(r);
    return { unit: row.unit, wasteQty: row.wasteQty, ...Object.fromEntries(MONEY_COLUMNS.map((c) => [c, row[c]])) };
  },
};
/** «Производство» (R11, R03, решение 8.1): строка — цех с видом; выпуск, передано точкам, потери, остаток на конец. Учредитель и гл. бухгалтер. */
export const production: ReportDefinition = {
  id: 'production', titleKey: title('production'), group: 'goods', access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('cexKind', 'status', { enumKey: 'common.cexKind' }), col('outputValue', 'money', { totals: true }),
    col('transferredValue', 'money', { totals: true }), col('writtenOffValue', 'money', { totals: true }), col('shortageValue', 'money', { totals: true }),
    unitCol(), { ...qtyCol('wasteQty'), totals: true }, col('wasteValue', 'money', { totals: true }), col('lossValue', 'money', { totals: true }),
    col('closingValue', 'money', { totals: true })],
  filters: [PERIOD, LOCATION, PRODUCT],
  query,
};
