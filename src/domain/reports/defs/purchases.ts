import { DOC_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, col, flagsCol, LOCATION, noScope, PERIOD, PERSON, statusFilter, SUPPLIER, title } from './common';

/** Закупки. Запрос — таск 05. */
export const purchases: ReportDefinition = {
  id: 'purchases', titleKey: title('purchases'), access: adminOnly, scope: noScope,
  columns: [col('date', 'date'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('purchaser', 'text'),
    col('supplier', 'text'), col('to', 'text'), col('lineCount', 'number'), col('sum', 'money', { totals: true }),
    col('receiptTotal', 'money', { totals: true }), col('status', 'status', { enumKey: 'common.docStatus' }), flagsCol()],
  filters: [PERIOD, LOCATION, SUPPLIER, PERSON, statusFilter(DOC_STATUSES, 'common.docStatus')],
};
