import type { ReportDefinition } from '../types';
import { adminOr, col, LOCATION, ownLocationScope, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';

/** Получено точкой за период (рестораны, Маркет). Запрос — таск 07. */
export const received: ReportDefinition = {
  id: 'received', titleKey: title('received'), access: adminOr('point_manager'), scope: ownLocationScope,
  columns: [col('location', 'text'), col('product', 'text'), unitCol(), qtyCol('qty'), col('value', 'money', { totals: true })],
  filters: [{ ...PERIOD, required: true }, LOCATION, PRODUCT],
};
