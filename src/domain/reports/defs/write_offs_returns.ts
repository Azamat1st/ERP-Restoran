import type { ReportDefinition } from '../types';
import { adminOnly, col, filter, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title } from './common';

/** Списания и возвраты. Запрос — таск 10. */
export const write_offs_returns: ReportDefinition = {
  id: 'write_offs_returns', titleKey: title('write_offs_returns'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('number', 'number'), col('kind', 'status', { enumKey: 'reports.writeOffKind' }), col('location', 'text'),
    col('to', 'text'), col('product', 'text'), qtyCol('qty'), col('reason', 'text'), col('photo', 'link'), col('author', 'text')],
  filters: [PERIOD, LOCATION, PRODUCT,
    filter('kind', 'status', { options: ['write_off', 'return_warehouse', 'return_supplier'], enumKey: 'reports.writeOffKind' })],
};
