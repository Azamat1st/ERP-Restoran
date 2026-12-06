import { boolean, date, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { TaskStatus } from '../../domain/platform/types';
import { locations, products } from './catalog';
import { pk, qty, ts } from './columns';
import { users } from './identity';
import { documents } from './ledger';
import { requestLines } from './movement';

export const purchaseTasks = pgTable(
  'purchase_tasks',
  {
    id: pk(),
    productId: uuid('product_id').notNull().references(() => products.id),
    qty: qty('qty').notNull(),
    purchasedQty: qty('purchased_qty').notNull().default(0),
    toLocationId: uuid('to_location_id').notNull().references(() => locations.id),
    origin: text('origin').$type<'request' | 'shortage' | 'min_stock'>().notNull(),
    requestLineId: uuid('request_line_id').references(() => requestLines.id),
    urgent: boolean('urgent').notNull().default(false),
    urgentReason: text('urgent_reason'),
    status: text('status').$type<TaskStatus>().notNull(),
    takenBy: uuid('taken_by').references(() => users.id),
    /** Назначенный учредителем закупщик (R24): видит задачу первой, другой её не берёт. Пишут только assignTask / assignRequestTasks. */
    assignedTo: uuid('assigned_to').references(() => users.id),
    /** Недостача приёмки, вернувшаяся в «осталось купить» (R29). */
    shortQty: qty('short_qty').notNull().default(0),
    /** Закрыто «Не докупать» (R30). */
    waivedQty: qty('waived_qty').notNull().default(0),
    createdAt: ts('created_at').notNull(),
    closedAt: ts('closed_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('purchase_tasks_status_idx').on(t.status)],
);

/**
 * Перенос обещанной даты заказа поставщику (R27) — только вставка (`erp_append_only`). Действующая дата — последняя непустая
 * `promised_date`, без переносов — `documents.delivery_date` (`promisedDateSql`). `promised_date = null` — «дата пока неизвестна».
 */
export const deliveryDelays = pgTable(
  'delivery_delays',
  {
    id: pk(),
    documentId: uuid('document_id').notNull().references(() => documents.id),
    previousDate: date('previous_date', { mode: 'string' }).notNull(),
    promisedDate: date('promised_date', { mode: 'string' }),
    reasonCode: text('reason_code').notNull(),
    reasonText: text('reason_text'),
    authorUserId: uuid('author_user_id').notNull().references(() => users.id),
    createdAt: ts('created_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
  },
  (t) => [index('delivery_delays_document_idx').on(t.documentId, t.createdAt)],
);
