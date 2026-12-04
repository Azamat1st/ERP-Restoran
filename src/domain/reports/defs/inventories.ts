import type { ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, title } from './common';

/** Инвентаризации. Запрос — таск 10. */
export const inventories: ReportDefinition = {
  id: 'inventories', titleKey: title('inventories'), access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('startedAt', 'datetime'),
    col('finishedAt', 'datetime'), col('by', 'text'), col('lineCount', 'number'), col('shortageValue', 'money', { totals: true }),
    col('surplusValue', 'money', { totals: true }), col('status', 'status', { enumKey: 'common.docStatus' })],
  filters: [PERIOD, LOCATION],
};
