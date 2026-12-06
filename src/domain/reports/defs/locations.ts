import type { ReportDefinition } from '../types';
import { locationsQuery } from '../queries';
import { adminOnly, bool, col, noScope, SEARCH, title } from './common';

export const locations: ReportDefinition = {
  id: 'locations', titleKey: title('locations'), access: adminOnly, scope: noScope,
  columns: [col('name', 'text'), col('type', 'status', { enumKey: 'common.locationType' }), col('cexKind', 'status', { enumKey: 'common.cexKind' }), bool('tracksStock'), bool('active'), bool('placeholder')],
  filters: [SEARCH],
  query: locationsQuery,
};
