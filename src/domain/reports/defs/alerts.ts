import { ALERT_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, PRODUCT, statusFilter, title } from './common';

/** Тревоги. Запрос — таск 11 (подпись вида тревоги — enumKey из namespace `alerts` таска 03). */
export const alerts: ReportDefinition = {
  id: 'alerts', titleKey: title('alerts'), access: adminOnly, scope: noScope,
  columns: [col('alertType', 'status'), col('createdAt', 'datetime'), col('location', 'text'), col('document', 'link'), col('responsible', 'text'),
    col('openHours', 'number'), col('explanation', 'text'), col('resolution', 'text'), col('resolvedBy', 'text'), col('resolvedAt', 'datetime')],
  filters: [PERIOD, LOCATION, PRODUCT, statusFilter(ALERT_STATUSES, 'common.alertStatus')],
};
