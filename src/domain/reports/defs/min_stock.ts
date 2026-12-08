import type { ReportDefinition } from '../types';
import { minStockQuery } from '../queries';
import { adminOr, bool, col, LOCATION, noScope, PRODUCT, qtyCol, title } from './common';
import { blindWhileCounting } from './balances';

export const min_stock: ReportDefinition = {
  id: 'min_stock', titleKey: title('min_stock'), access: adminOr('purchaser'), scope: noScope,
  columns: [col('product', 'text'), col('location', 'text'), qtyCol('minQty'), qtyCol('current'), bool('belowMin')],
  filters: [LOCATION, PRODUCT],
  // «Сейчас» — учёт точки, «ниже минимума» его сужает: пока там идёт подсчёт, обе ячейки пусты (`isBookHidden`), экран и выгрузка.
  query: blindWhileCounting(minStockQuery, ['current', 'belowMin']),
};
