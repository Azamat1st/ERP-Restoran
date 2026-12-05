import type { ReportDefinition } from '../types';
import { workersQuery } from '../queries';
import { founderOnly, bool, col, LOCATION, noScope, SEARCH, title } from './common';

export const workers: ReportDefinition = {
  id: 'workers', titleKey: title('workers'), access: founderOnly, scope: noScope,
  columns: [col('fullName', 'text'), col('location', 'text'), bool('active'), col('pinLockedUntil', 'datetime')],
  filters: [LOCATION, SEARCH],
  query: workersQuery,
};
