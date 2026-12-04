import { DISCREPANCY_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, bool, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';

/** Расхождения. Запрос — таск 07. */
export const discrepancies: ReportDefinition = {
  id: 'discrepancies', titleKey: title('discrepancies'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('location', 'text'), col('incoming', 'link'), col('from', 'text'), col('receivedBy', 'text'),
    col('shortageValue', 'money', { totals: true }), col('surplusValue', 'money', { totals: true }),
    col('status', 'status', { enumKey: 'common.discrepancyStatus' }), col('resolution', 'text'), col('resolvedBy', 'text'),
    col('resolvedAt', 'datetime'), bool('notBlind')],
  filters: [PERIOD, LOCATION, statusFilter(DISCREPANCY_STATUSES, 'common.discrepancyStatus')],
};
