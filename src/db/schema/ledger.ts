import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn, bigserial, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, unique, uuid,
} from 'drizzle-orm/pg-core';
import type { DocKind, DocStatus, DocType } from '../../domain/platform/types';
import { locations, products, suppliers } from './catalog';
import { money, pk, qty, ts } from './columns';
import { files } from './files';
import { users, workers } from './identity';
import { requestLines, requests } from './movement';
import { customers } from './sales';

/** Шапка документа. Триггер разрешает менять только status, current_revision, accepted_at, cancelled_at; DELETE запрещён. */
export const documents = pgTable(
  'documents',
  {
    id: pk(),
    type: text('type').$type<DocType>().notNull(),
    kind: text('kind').$type<Exclude<DocKind, null>>(),
    number: integer('number').notNull(),
    status: text('status').$type<DocStatus>().notNull(),
    currentRevision: integer('current_revision').notNull().default(1),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    fromLocationId: uuid('from_location_id').references(() => locations.id),
    toLocationId: uuid('to_location_id').references(() => locations.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    sourceDocumentId: uuid('source_document_id').references((): AnyPgColumn => documents.id),
    requestId: uuid('request_id').references((): AnyPgColumn => requests.id),
    authorUserId: uuid('author_user_id').notNull().references(() => users.id),
    workerId: uuid('worker_id').references(() => workers.id),
    carrierWorkerId: uuid('carrier_worker_id').references(() => workers.id),
    carrierText: text('carrier_text'),
    invoiceNumber: text('invoice_number'),
    receiptTotal: money('receipt_total'),
    noReceipt: boolean('no_receipt').notNull().default(false),
    totalMismatchReason: text('total_mismatch_reason'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    deliveryDate: date('delivery_date', { mode: 'string' }),
    deliveryNote: text('delivery_note'),
    /** Оплата закупки (таск 14): `advance` — из подотчёта, `debt` — в долг; у прочих документов null. Шапка: 9-е и 10-е поле. */
    paymentMethod: text('payment_method').$type<'advance' | 'debt'>(),
    paymentLegalEntityId: uuid('payment_legal_entity_id'),
    /** Покупатель отгрузки `sale` (круг 3, САЛОМ); у прочих документов null. Не в шапке и не в изменяемых — неизменяема. */
    customerId: uuid('customer_id').references((): AnyPgColumn => customers.id),
    dueAt: ts('due_at'),
    photoFlag: text('photo_flag').$type<'ok' | 'far' | 'unknown'>(),
    withoutTask: boolean('without_task').notNull().default(false),
    performedByAdmin: boolean('performed_by_admin').notNull().default(false),
    isBlind: boolean('is_blind'),
    carrierUnsignedReason: text('carrier_unsigned_reason'),
    createdAt: ts('created_at').notNull(),
    clientCreatedAt: ts('client_created_at'),
    sessionId: uuid('session_id').notNull(),
    deviceId: text('device_id'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    acceptedAt: ts('accepted_at'),
    cancelledAt: ts('cancelled_at'),
  },
  (t) => [
    unique('documents_type_number_uq').on(t.type, t.number),
    index('documents_created_idx').on(t.createdAt),
    index('documents_location_created_idx').on(t.locationId, t.createdAt),
    index('documents_type_status_idx').on(t.type, t.status),
    index('documents_supplier_invoice_idx').on(t.supplierId, t.invoiceNumber),
  ],
);

/** ⊘ Строки документа по версиям. */
export const documentLines = pgTable(
  'document_lines',
  {
    id: pk(),
    documentId: uuid('document_id').notNull().references(() => documents.id),
    revision: integer('revision').notNull(),
    lineNo: integer('line_no').notNull(),
    productId: uuid('product_id').notNull().references(() => products.id),
    qty: qty('qty').notNull(),
    pieces: integer('pieces'),
    pieceWeights: qty('piece_weights').array(),
    enteredQty: qty('entered_qty'),
    enteredUnit: text('entered_unit'),
    pricePerUnit: money('price_per_unit'),
    orderedQty: qty('ordered_qty'),
    taskIds: uuid('task_ids').array(),
    requestLineId: uuid('request_line_id').references(() => requestLines.id),
    workerId: uuid('worker_id').references(() => workers.id),
    overTaskReason: text('over_task_reason'),
    priceConfirmed: boolean('price_confirmed').notNull().default(false),
    notReceived: boolean('not_received').notNull().default(false),
    note: text('note'),
    /** Знак строки у видов с правилом `line` (разделка, выпуск по рецепту): −1 сырьё, +1 результат (круг 3). */
    direction: smallint('direction'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('document_lines_product_idx').on(t.productId), index('document_lines_document_idx').on(t.documentId, t.revision),
    check('document_lines_direction_valid', sql`${t.direction} IN (-1, 1)`)],
);

/** ⊘ Фото документа по версиям. */
export const documentPhotos = pgTable(
  'document_photos',
  {
    documentId: uuid('document_id').notNull().references(() => documents.id),
    revision: integer('revision').notNull(),
    fileId: uuid('file_id').notNull().references(() => files.id),
    role: text('role').$type<'receipt' | 'invoice' | 'goods' | 'scale' | 'damage'>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.revision, t.fileId] })],
);

/** ⊘ События документа: создание, переходы статусов, версии, отмена. */
export const documentEvents = pgTable(
  'document_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    documentId: uuid('document_id').notNull().references(() => documents.id),
    at: ts('at').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    workerId: uuid('worker_id').references(() => workers.id),
    kind: text('kind').notNull(),
    fromStatus: text('from_status').$type<DocStatus>(),
    toStatus: text('to_status').$type<DocStatus>(),
    reason: text('reason'),
    data: jsonb('data'),
  },
  (t) => [index('document_events_document_idx').on(t.documentId)],
);

/** ⊘ Движения остатка; остаток = SUM(qty_delta) по (location_id, product_id) (§17). */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    documentId: uuid('document_id').notNull().references(() => documents.id),
    revision: integer('revision').notNull(),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    productId: uuid('product_id').notNull().references(() => products.id),
    qtyDelta: qty('qty_delta').notNull(),
    piecesDelta: integer('pieces_delta').notNull().default(0),
    at: ts('at').notNull(),
  },
  (t) => [
    index('stock_movements_location_product_idx').on(t.locationId, t.productId),
    index('stock_movements_at_idx').on(t.at),
    index('stock_movements_document_idx').on(t.documentId),
  ],
);
