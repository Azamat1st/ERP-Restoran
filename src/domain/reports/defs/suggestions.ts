import { SUGGESTION_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';

/** Предложения. Запрос — таск 06. */
export const suggestions: ReportDefinition = {
  id: 'suggestions', titleKey: title('suggestions'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('author', 'text'), col('recordedBy', 'text'), col('role', 'status', { enumKey: 'common.role' }),
    col('location', 'text'), col('screen', 'text'), col('text', 'text'), col('photo', 'link'),
    col('status', 'status', { enumKey: 'common.suggestionStatus' }), col('reply', 'text'), col('changedBy', 'text'), col('changedAt', 'datetime')],
  filters: [PERIOD, LOCATION, statusFilter(SUGGESTION_STATUSES, 'common.suggestionStatus')],
};
