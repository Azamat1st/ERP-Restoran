import { index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { locations, suppliers } from './catalog';
import { documents } from './ledger';
import { users } from './identity';
import { legalEntities } from './moneyRefs';

// Долги поставщикам (M.3.2, payables/debts). Долг = SUM(amount_delta) по поставщику; по накладной — запись-накладная минус распределения.
// Обе таблицы только на вставку (триггер): исправление — новой записью `correction`.

export const SUPPLIER_DEBT_KINDS = ['invoice', 'expense_on_credit', 'payment', 'prepayment', 'claim', 'return', 'opening', 'correction'] as const;
export type SupplierDebtKind = (typeof SUPPLIER_DEBT_KINDS)[number];
export const SUPPLIER_DEBT_SOURCES = ['purchase', 'receipt', 'shift_line', 'discrepancy', 'supplier_return', 'bank_line', 'money_doc', 'advance', 'opening', 'due_date'] as const;
export type SupplierDebtSource = (typeof SUPPLIER_DEBT_SOURCES)[number];

export const supplierDebtEntries = pgTable('supplier_debt_entries', {
  id: pk(),
  supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
  legalEntityId: uuid('legal_entity_id').references(() => legalEntities.id),
  locationId: uuid('location_id').references(() => locations.id),
  kind: text('kind').$type<SupplierDebtKind>().notNull(),
  /** Накладная, расход «в долг» и остаток — плюс; оплата, предоплата, претензия и возврат — минус; поправка — любой знак. */
  amountDelta: money('amount_delta').notNull(),
  /** Закупка или входящий документ-источник: по нему слепота точки (С24). */
  documentId: uuid('document_id').references(() => documents.id),
  sourceKind: text('source_kind').$type<SupplierDebtSource>().notNull(),
  sourceId: text('source_id').notNull(),
  revision: integer('revision').notNull().default(1),
  /** Для поправки — накладная, которую она меняет. */
  invoiceEntryId: uuid('invoice_entry_id'),
  invoiceNumber: text('invoice_number'),
  dueDate: text('due_date'),
  businessDate: text('business_date').notNull(),
  /** Одна запись на причину: `<вид>:<источник>:<id>:<ревизия>`; повтор — та же запись. */
  dedupeKey: text('dedupe_key').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  uniqueIndex('supplier_debt_entries_dedupe_uq').on(t.dedupeKey),
  index('supplier_debt_entries_supplier_idx').on(t.supplierId, t.createdAt),
  index('supplier_debt_entries_document_idx').on(t.documentId),
]);

/** Распределение отрицательной записи (оплата, предоплата, претензия, возврат) по накладным; сумма — положительная. */
export const debtAllocations = pgTable('debt_allocations', {
  id: pk(),
  paymentEntryId: uuid('payment_entry_id').notNull().references(() => supplierDebtEntries.id),
  invoiceEntryId: uuid('invoice_entry_id').notNull().references(() => supplierDebtEntries.id),
  amount: money('amount').notNull(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('debt_allocations_invoice_idx').on(t.invoiceEntryId), index('debt_allocations_payment_idx').on(t.paymentEntryId)]);

/** Платёж одного ИП за накладную другого: плательщик теперь должен «владельцу» накладной. */
export const interEntityDebts = pgTable('inter_entity_debts', {
  id: pk(),
  payerLegalEntityId: uuid('payer_legal_entity_id').notNull().references(() => legalEntities.id),
  debtorLegalEntityId: uuid('debtor_legal_entity_id').notNull().references(() => legalEntities.id),
  amountDelta: money('amount_delta').notNull(),
  sourceEntryId: uuid('source_entry_id').notNull().references(() => supplierDebtEntries.id),
  createdAt: ts('created_at').notNull(),
});
