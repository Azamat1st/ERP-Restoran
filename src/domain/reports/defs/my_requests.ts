import { REQUEST_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { authorScope, bool, col, onlyRoles, PERIOD, statusFilter, title } from './common';

/** Мои заявки (автор заявки). Запрос — таск 09. */
export const my_requests: ReportDefinition = {
  id: 'my_requests', titleKey: title('my_requests'), access: onlyRoles('point_manager', 'cex_receiver', 'warehouse_receiver'), scope: authorScope,
  columns: [col('number', 'number'), col('date', 'datetime'), col('lineCount', 'number'), bool('urgent'),
    col('status', 'status', { enumKey: 'common.requestStatus' }), col('progress', 'text'), col('updatedAt', 'datetime')],
  filters: [PERIOD, statusFilter(REQUEST_STATUSES, 'common.requestStatus')],
};
