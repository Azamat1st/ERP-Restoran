import type { ReportDefinition } from '../types';
import { minStockQuery } from '../queries';
import { adminOr, bool, col, LOCATION, noScope, PRODUCT, qtyCol, title } from './common';

export const min_stock: ReportDefinition = {
  id: 'min_stock', titleKey: title('min_stock'), access: adminOr('purchaser'), scope: noScope,
  columns: [col('product', 'text'), col('location', 'text'), qtyCol('minQty'), qtyCol('current'), bool('belowMin')],
  filters: [LOCATION, PRODUCT],
  query: minStockQuery,
};
