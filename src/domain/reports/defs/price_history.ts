import type { ReportDefinition } from '../types';
import { adminOr, col, noScope, PERIOD, PRODUCT, SUPPLIER, title } from './common';

/** История цен. Запрос — таск 05. */
export const price_history: ReportDefinition = {
  id: 'price_history', titleKey: title('price_history'), access: adminOr('purchaser'), scope: noScope,
  columns: [col('product', 'text'), col('date', 'date'), col('supplier', 'text'), col('price', 'money'), col('vsPrevPct', 'percent'),
    col('vsAvgPct', 'percent'), col('document', 'link')],
  filters: [PERIOD, PRODUCT, SUPPLIER],
};
