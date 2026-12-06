import { integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { ts } from './columns';
import { users } from './identity';

// Отметки экскурсий (U.3.6, identity): что сотрудник уже видел. Таблица не журнальная: «Пройти заново» удаляет свои строки.
// Ключ: `ws:<вид пространства>` — главная, `sec:<id раздела>` — раздел, `sec:auto` с `skipped` — «Не показывать в других разделах».

export const TOUR_OUTCOMES = ['finished', 'skipped'] as const;
export type TourOutcome = (typeof TOUR_OUTCOMES)[number];

export const userTours = pgTable('user_tours', {
  userId: uuid('user_id').notNull().references(() => users.id),
  tourKey: text('tour_key').notNull(),
  /** Версия экскурсии на момент просмотра: подъём версии в коде показывает её заново. */
  version: integer('version').notNull(),
  outcome: text('outcome').$type<TourOutcome>().notNull(),
  at: ts('at').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.tourKey] })]);
