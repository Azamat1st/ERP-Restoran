import { DOC_TYPES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title } from './common';

/** Журнал операций (§12). Запрос — таск 11. */
export const journal: ReportDefinition = {
  id: 'journal', titleKey: title('journal'), access: adminOnly, scope: noScope,
  columns: [col('at', 'datetime'), col('docType', 'status', { enumKey: 'common.docType' }), col('number', 'number'), col('location', 'text'),
    col('route', 'text'), col('product', 'text'), qtyCol('qty'), col('pieces', 'number'), col('author', 'text'), col('worker', 'text'),
    col('carrier', 'text'), col('device', 'text'), flagsCol()],
  filters: [PERIOD, LOCATION, PRODUCT, filter('docType', 'docType', { options: DOC_TYPES, enumKey: 'common.docType' })],
};
