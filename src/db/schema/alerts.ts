import { bigserial, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { locations, products } from './catalog';
import { pk, ts } from './columns';
import { users } from './identity';
import { documents } from './ledger';

export const alerts = pgTable(
  'alerts',
  {
    id: pk(),
    type: text('type').notNull(),
    status: text('status').$type<'open' | 'waiting_explanation' | 'resolved' | 'auto_closed'>().notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    locationId: uuid('location_id').references(() => locations.id),
    documentId: uuid('document_id').references(() => documents.id),
    productId: uuid('product_id').references(() => products.id),
    responsibleUserId: uuid('responsible_user_id').references(() => users.id),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: ts('created_at').notNull(),
    resolvedAction: text('resolved_action'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: ts('resolved_at'),
    resolutionComment: text('resolution_comment'),
    resolutionEmployeeId: uuid('resolution_employee_id').references(() => users.id),
  },
  (t) => [index('alerts_status_created_idx').on(t.status, t.createdAt)],
);

/** ⊘ События тревоги. */
export const alertEvents = pgTable(
  'alert_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    alertId: uuid('alert_id').notNull().references(() => alerts.id),
    at: ts('at').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    kind: text('kind').notNull(),
    text: text('text'),
  },
  (t) => [index('alert_events_alert_idx').on(t.alertId)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    userId: uuid('user_id').notNull().references(() => users.id),
    kind: text('kind').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: ts('created_at').notNull(),
    readAt: ts('read_at'),
  },
  (t) => [index('notifications_user_created_idx').on(t.userId, t.createdAt)],
);
