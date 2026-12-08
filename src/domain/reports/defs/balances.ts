import { isBookHidden } from '@/domain/movement/pointStock';
import { withTx } from '@/domain/platform';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { balancesQuery } from '../queries';
import { adminOr, bool, col, LOCATION, ownLocationScope, PRODUCT, qtyCol, SEARCH, title, unitCol } from './common';

/** Колонки с учётом: во время подсчёта инвентаризации их ячейки пустые (D10). */
const BOOK_FIELDS = ['qty', 'pieces', 'minQty', 'belowMin', 'negative'] as const;
const blank = (row: Row, fields: readonly string[]): Row => ({ ...row, ...Object.fromEntries(fields.map((f) => [f, null])) });

/** Закон «Слепой подсчёт»: у строк каждой точки страницы, где идёт подсчёт (`isBookHidden` по точке), ячейки учёта пусты —
 *  и с фильтром точки, и в общем списке без него (закупщик, гл. бухгалтер); экран и выгрузка. */
async function hiddenLocations({ ctx }: QueryArgs, rows: readonly Row[]): Promise<Set<string>> {
  const ids = [...new Set(rows.map((r) => String(r.locationId)))];
  if (ids.length === 0) return new Set();
  return withTx(async (tx) => {
    const hidden = new Set<string>();
    for (const id of ids) if (await isBookHidden(tx, ctx, id)) hidden.add(id);
    return hidden;
  });
}
/** Ячейки `fields` (по умолчанию — колонки учёта «Остатков») пусты у строк точек, где идёт подсчёт; строке нужен `locationId`. */
export const blindWhileCounting = (query: ReportQuery, fields: readonly string[] = BOOK_FIELDS): ReportQuery => ({
  ...query,
  async page(args) {
    const page = await query.page(args);
    const hidden = await hiddenLocations(args, page.rows);
    return hidden.size === 0 ? page : { ...page, rows: page.rows.map((r) => (hidden.has(String(r.locationId)) ? blank(r, fields) : r)) };
  },
});

/** Остатки склада и цеха (§12, история 79): админ — все, закупщик — склады и цеха, приёмщик — своя точка. */
export const balances: ReportDefinition = {
  id: 'balances', titleKey: title('balances'), access: adminOr('purchaser', 'warehouse_receiver', 'cex_receiver'), scope: ownLocationScope,
  columns: [col('location', 'text'), col('product', 'text'), unitCol(), qtyCol('qty'), col('pieces', 'number'), qtyCol('minQty'), bool('belowMin')],
  filters: [LOCATION, PRODUCT, SEARCH],
  query: blindWhileCounting(balancesQuery),
};
