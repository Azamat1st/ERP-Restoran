import { DOC_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, bool, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';

/** Отгрузки и возвраты. Запрос — таск 09. */
export const transfers: ReportDefinition = {
  id: 'transfers', titleKey: title('transfers'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('from', 'text'),
    col('to', 'text'), col('lineCount', 'number'), col('carrier', 'text'), bool('unsigned'),
    col('status', 'status', { enumKey: 'common.docStatus' }), col('reason', 'text')],
  filters: [PERIOD, LOCATION, statusFilter(DOC_STATUSES, 'common.docStatus')],
};
