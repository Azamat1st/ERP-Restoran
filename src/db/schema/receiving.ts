import { type AnyPgColumn, boolean, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { locations, products } from './catalog';
import { money, pk, qty, ts } from './columns';
import { users } from './identity';
import { documentLines, documents } from './ledger';

/** ⊘ Накладная к приёмке (шаг «Накладная»). */
export const receiptInvoices = pgTable('receipt_invoices', {
  id: pk(),
  receiptId: uuid('receipt_id').notNull().references(() => documents.id),
  revision: integer('revision').notNull(),
  invoiceNumber: text('invoice_number').notNull(),
  invoiceTotal: money('invoice_total'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
});

/** ⊘ Строки накладной. */
export const receiptInvoiceLines = pgTable('receipt_invoice_lines', {
  id: pk(),
  receiptInvoiceId: uuid('receipt_invoice_id').notNull().references(() => receiptInvoices.id),
  incomingLineId: uuid('incoming_line_id').references(() => documentLines.id),
  productId: uuid('product_id').notNull().references(() => products.id),
  invoiceQty: qty('invoice_qty').notNull(),
  invoicePrice: money('invoice_price'),
});

/** Расхождения приёмок и инвентаризаций — одна таблица для «Плюсов и минусов». */
export const discrepancies = pgTable(
  'discrepancies',
  {
    id: pk(),
    source: text('source').$type<'receipt' | 'inventory'>().notNull(),
    receiptId: uuid('receipt_id').references(() => documents.id),
    incomingDocumentId: uuid('incoming_document_id').references(() => documents.id),
    inventoryId: uuid('inventory_id').references(() => documents.id),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    status: text('status').$type<'open' | 'resolved' | 'superseded'>().notNull(),
    resolution: text('resolution').$type<
      'supplier_claim' | 'employee_fault' | 'write_off' | 'accept_surplus' | 'accepted' | 'within_tolerance' | 'matched_after_recount' | 'surplus_accepted'
    >(),
    employeeUserId: uuid('employee_user_id').references(() => users.id),
    comment: text('comment'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: ts('resolved_at'),
    shortageValue: money('shortage_value'),
    surplusValue: money('surplus_value'),
    supersededBy: uuid('superseded_by').references((): AnyPgColumn => discrepancies.id),
    isBlind: boolean('is_blind').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('discrepancies_location_created_idx').on(t.locationId, t.createdAt)],
);

/** ⊘ Строки расхождения. */
export const discrepancyLines = pgTable('discrepancy_lines', {
  id: pk(),
  discrepancyId: uuid('discrepancy_id').notNull().references(() => discrepancies.id),
  productId: uuid('product_id').notNull().references(() => products.id),
  orderedQty: qty('ordered_qty'),
  expectedQty: qty('expected_qty').notNull(),
  receivedQty: qty('received_qty').notNull(),
  diffQty: qty('diff_qty').notNull(),
  diffPieces: integer('diff_pieces'),
  withinTolerance: boolean('within_tolerance').notNull(),
  pricePerUnit: money('price_per_unit'),
  value: money('value'),
});
