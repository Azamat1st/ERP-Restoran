import { bigserial, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { EventEntity } from '../../domain/platform/types';
import { ts } from './columns';
import { users, workers } from './identity';

/** ⊘ События рабочих сущностей (D02). Пишет только platform.recordEntityEvent. */
export const entityEvents = pgTable(
  'entity_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    entity: text('entity').$type<EventEntity>().notNull(),
    entityId: uuid('entity_id').notNull(),
    at: ts('at').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    workerId: uuid('worker_id').references(() => workers.id),
    kind: text('kind').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reason: text('reason'),
    data: jsonb('data'),
  },
  (t) => [index('entity_events_entity_idx').on(t.entity, t.entityId)],
);
