import { type AnyPgColumn, boolean, date, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import type { RequestStatus } from '../../domain/platform/types';
import { locations, products } from './catalog';
import { pk, qty, ts } from './columns';
import { users } from './identity';
import { documents } from './ledger';

export const requests = pgTable('requests', {
  id: pk(),
  number: integer('number').notNull().unique(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  status: text('status').$type<RequestStatus>().notNull(),
  urgent: boolean('urgent').notNull().default(false),
  urgentReason: text('urgent_reason'),
  note: text('note'),
  closedReason: text('closed_reason'),
  /** «Нужно к» (R25): день в поясе бизнеса; задаёт только createRequest, после создания не меняется. */
  neededBy: date('needed_by', { mode: 'string' }),
  createdAt: ts('created_at').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
});

export const requestLines = pgTable('request_lines', {
  id: pk(),
  requestId: uuid('request_id').notNull().references((): AnyPgColumn => requests.id),
  productId: uuid('product_id').notNull().references(() => products.id),
  qty: qty('qty').notNull(),
  sourceLocationId: uuid('source_location_id').references(() => locations.id),
  shippedQty: qty('shipped_qty').notNull().default(0),
  taskId: uuid('task_id'),
});

/** Черновик подсчёта инвентаризации до завершения. */
export const inventoryCounts = pgTable(
  'inventory_counts',
  {
    inventoryId: uuid('inventory_id').notNull().references((): AnyPgColumn => documents.id),
    productId: uuid('product_id').notNull().references(() => products.id),
    qty: qty('qty'),
    pieces: integer('pieces'),
    countedBy: uuid('counted_by').notNull().references(() => users.id),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.inventoryId, t.productId] })],
);
