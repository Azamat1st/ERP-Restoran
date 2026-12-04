import { DOC_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { authorScope, col, flagsCol, onlyRoles, PERIOD, statusFilter, title } from './common';

/** Мои закупки. Запрос — таск 05. */
export const my_purchases: ReportDefinition = {
  id: 'my_purchases', titleKey: title('my_purchases'), access: onlyRoles('purchaser'), scope: authorScope,
  columns: [col('date', 'datetime'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('supplier', 'text'),
    col('to', 'text'), col('lineCount', 'number'), col('sum', 'money'), col('status', 'status', { enumKey: 'common.docStatus' }), flagsCol()],
  filters: [PERIOD, statusFilter(DOC_STATUSES, 'common.docStatus')],
};
