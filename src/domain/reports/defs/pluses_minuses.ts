import type { ReportDefinition } from '../types';
import { adminOnly, bool, col, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title } from './common';

/** Плюсы и минусы; итоги «плюс», «минус», «итого». Запрос — таск 11. */
export const pluses_minuses: ReportDefinition = {
  id: 'pluses_minuses', titleKey: title('pluses_minuses'), access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('date', 'date'), col('source', 'status', { enumKey: 'reports.source' }), col('document', 'link'),
    col('product', 'text'), qtyCol('expected'), qtyCol('actual'), qtyCol('diff'), col('value', 'money', { totals: true }),
    col('resolution', 'text'), col('resolvedBy', 'text'), col('resolvedAt', 'datetime'), bool('notBlind')],
  filters: [PERIOD, LOCATION, PRODUCT],
};
