import { isBookHidden } from '@/domain/movement/pointStock';
import { withTx } from '@/domain/platform';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { balancesQuery } from '../queries';
import { adminOr, bool, col, LOCATION, ownLocationScope, PRODUCT, qtyCol, SEARCH, title, unitCol } from './common';

/** Колонки с учётом: во время подсчёта инвентаризации их ячейки пустые (D10). */
const BOOK_FIELDS = ['qty', 'pieces', 'minQty', 'belowMin', 'negative'] as const;
const blank = (row: Row): Row => ({ ...row, ...Object.fromEntries(BOOK_FIELDS.map((f) => [f, null])) });

/** Работнику точки, где идёт подсчёт (область — своя точка, не админ), — те же строки с пустыми ячейками учёта: экран и выгрузка. */
const hidesBook = ({ ctx, scope }: QueryArgs) => (scope?.locationId ? withTx((tx) => isBookHidden(tx, ctx, scope.locationId!)) : Promise.resolve(false));
const blindWhileCounting = (query: ReportQuery): ReportQuery => ({
  ...query,
  async page(args) {
    const page = await query.page(args);
    return (await hidesBook(args)) ? { ...page, rows: page.rows.map(blank) } : page;
  },
});

/** Остатки склада и цеха (§12, история 79): админ — все, закупщик — склады и цеха, приёмщик — своя точка. */
export const balances: ReportDefinition = {
  id: 'balances', titleKey: title('balances'), access: adminOr('purchaser', 'warehouse_receiver', 'cex_receiver'), scope: ownLocationScope,
  columns: [col('location', 'text'), col('product', 'text'), unitCol(), qtyCol('qty'), col('pieces', 'number'), qtyCol('minQty'), bool('belowMin')],
  filters: [LOCATION, PRODUCT, SEARCH],
  query: blindWhileCounting(balancesQuery),
};
