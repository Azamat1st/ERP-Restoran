import { type Actor, DOC_TYPES } from '@/domain/platform/types';
import type { ReportDefinition, ReportScope } from '../types';
import { col, filter, flagsCol, PERIOD, title } from './common';

/** История сотрудника: документы своей точки, у закупщика — свои; непринятые входящие — без количеств. Запрос — таск 09. */
export const my_history: ReportDefinition = {
  id: 'my_history', titleKey: title('my_history'), access: (actor: Actor) => actor.role !== 'admin',
  scope: (actor: Actor): ReportScope => (actor.role === 'purchaser' || !actor.locationId ? { authorUserId: actor.userId } : { locationId: actor.locationId }),
  columns: [col('at', 'datetime'), col('docType', 'status', { enumKey: 'common.docType' }), col('number', 'number'), col('route', 'text'),
    col('lineCount', 'number'), col('status', 'status', { enumKey: 'common.docStatus' }), col('author', 'text'), flagsCol()],
  filters: [PERIOD, filter('docType', 'docType', { options: DOC_TYPES, enumKey: 'common.docType' })],
};
