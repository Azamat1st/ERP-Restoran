import type { ReportDefinition } from '../types';
import { adminOnly, col, noScope, PERIOD, PERSON, title } from './common';

/** Закупщики. Запрос — таск 11. */
export const purchasers: ReportDefinition = {
  id: 'purchasers', titleKey: title('purchasers'), access: adminOnly, scope: noScope,
  columns: [col('purchaser', 'text'), col('purchaseCount', 'number'), col('sum', 'money', { totals: true }), col('noReceiptPct', 'percent'),
    col('withoutTask', 'number'), col('discrepancyCount', 'number'), col('shortageValue', 'money', { totals: true }), col('priceGrowthAlerts', 'number')],
  filters: [PERIOD, PERSON],
};
