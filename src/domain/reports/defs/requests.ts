import { REQUEST_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, statusFilter, title, unitCol } from './common';

/** Заявки — строка на каждую строку заявки. Запрос — таск 09. */
export const requests: ReportDefinition = {
  id: 'requests', titleKey: title('requests'), access: adminOnly, scope: noScope,
  columns: [col('number', 'number'), col('date', 'datetime'), col('location', 'text'), col('author', 'text'), col('urgent', 'text'),
    col('status', 'status', { enumKey: 'common.requestStatus' }), col('product', 'text'), unitCol(), qtyCol('qty'), qtyCol('shipped'),
    col('source', 'text'), col('lineState', 'status', { enumKey: 'reports.lineState' })],
  filters: [PERIOD, LOCATION, PRODUCT, statusFilter(REQUEST_STATUSES, 'common.requestStatus')],
};
