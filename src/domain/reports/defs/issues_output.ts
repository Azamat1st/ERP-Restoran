import type { ReportDefinition } from '../types';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';

/** Выдачи и выпуск — строка на каждую строку документа. Запрос — таск 10. */
export const issues_output: ReportDefinition = {
  id: 'issues_output', titleKey: title('issues_output'), access: adminOnly, scope: noScope,
  columns: [col('at', 'datetime'), col('location', 'text'), col('docType', 'status', { enumKey: 'common.docType' }), col('number', 'number'),
    col('product', 'text'), unitCol(), qtyCol('qty'), col('pieces', 'number'), col('worker', 'text'), col('recordedBy', 'text'), flagsCol()],
  filters: [PERIOD, LOCATION, PRODUCT, filter('docType', 'docType', { options: ['issue', 'output'], enumKey: 'common.docType' })],
};
