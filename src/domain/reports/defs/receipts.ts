import type { ReportDefinition } from '../types';
import { adminOnly, bool, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';

/** Приёмки. Запрос — таск 07. */
export const receipts: ReportDefinition = {
  id: 'receipts', titleKey: title('receipts'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('location', 'text'), col('incoming', 'link'), col('receivedBy', 'text'),
    col('result', 'status', { enumKey: 'reports.result' }), bool('notBlind'), bool('recounted')],
  filters: [PERIOD, LOCATION, statusFilter(['match', 'within_tolerance', 'discrepancy'], 'reports.result')],
};
