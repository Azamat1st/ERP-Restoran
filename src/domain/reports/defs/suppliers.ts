import type { ReportDefinition } from '../types';
import { suppliersQuery } from '../queries';
import { adminOnly, bool, col, noScope, REVIEW, SEARCH, title } from './common';

export const suppliers: ReportDefinition = {
  id: 'suppliers', titleKey: title('suppliers'), access: adminOnly, scope: noScope,
  columns: [col('name', 'text'), col('phone', 'text'), col('note', 'text'), bool('active'), bool('needsReview')],
  filters: [REVIEW, SEARCH],
  query: suppliersQuery,
};
