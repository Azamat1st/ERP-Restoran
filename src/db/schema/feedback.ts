import { sql } from 'drizzle-orm';
import { check, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { Role } from '../../domain/platform/types';
import { locations } from './catalog';
import { pk, ts } from './columns';
import { files } from './files';
import { users, workers } from './identity';

export const suggestions = pgTable(
  'suggestions',
  {
    id: pk(),
    authorUserId: uuid('author_user_id').references(() => users.id),
    authorWorkerId: uuid('author_worker_id').references(() => workers.id),
    recordedByUserId: uuid('recorded_by_user_id').notNull().references(() => users.id),
    text: text('text').notNull(),
    photoFileId: uuid('photo_file_id').references(() => files.id),
    screen: text('screen').notNull(),
    role: text('role').$type<Role>(),
    locationId: uuid('location_id').references(() => locations.id),
    status: text('status').$type<'new' | 'accepted' | 'rejected'>().notNull().default('new'),
    reply: text('reply'),
    statusChangedBy: uuid('status_changed_by').references(() => users.id),
    statusChangedAt: ts('status_changed_at'),
    createdAt: ts('created_at').notNull(),
    clientCreatedAt: ts('client_created_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
  },
  (t) => [check('suggestions_one_author', sql`(${t.authorUserId} is null) <> (${t.authorWorkerId} is null)`)],
);
