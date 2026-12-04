import type { ReportDefinition } from '../types';
import { productsQuery } from '../queries';
import { adminOnly, bool, col, noScope, REVIEW, SEARCH, title, unitCol } from './common';

/** Товары; фильтр «Проверить» — добавленные закупщиком (§6). */
export const products: ReportDefinition = {
  id: 'products', titleKey: title('products'), access: adminOnly, scope: noScope,
  columns: [col('name', 'text'), col('group', 'text'), unitCol(), col('packUnits', 'text'), bool('isMeat'), bool('hasPieces'),
    col('supplyLocation', 'text', { emptyKey: 'reports.value.purchaser' }), bool('active'), bool('needsReview')],
  filters: [REVIEW, SEARCH],
  query: productsQuery,
};
