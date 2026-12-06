import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pk, ts } from './columns';
import { users } from './identity';
import { dailyReports, shifts } from './cash';

/**
 * ⊘ События отчёта дня (M05): «Проверен», «Попросить правку», правка сданной смены новой ревизией с причиной.
 * Только вставка (триггер): прежние суммы правки лежат в `data.before`, а не затираются.
 */
export const dailyReportEvents = pgTable('daily_report_events', {
  id: pk(),
  reportId: uuid('report_id').notNull().references(() => dailyReports.id),
  shiftId: uuid('shift_id').references(() => shifts.id),
  kind: text('kind').$type<'checked' | 'fix_requested' | 'revised'>().notNull(),
  revision: integer('revision'),
  reason: text('reason'),
  data: jsonb('data'),
  actorUserId: uuid('actor_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').unique(),
  at: ts('at').notNull(),
}, (t) => [index('daily_report_events_report_idx').on(t.reportId, t.at)]);
