import { ROLES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { usersQuery } from '../queries';
import { founderOnly, bool, col, filter, LOCATION, noScope, SEARCH, title } from './common';

export const users: ReportDefinition = {
  id: 'users', titleKey: title('users'), access: founderOnly, scope: noScope,
  columns: [col('fullName', 'text'), col('login', 'text'), col('role', 'status', { enumKey: 'common.role' }), col('location', 'text'),
    col('locale', 'status', { enumKey: 'reports.locale' }), bool('active'), bool('mustChangePassword'), col('createdAt', 'datetime')],
  filters: [LOCATION, filter('role', 'status', { options: ROLES, enumKey: 'common.role' }), SEARCH],
  query: usersQuery,
};
