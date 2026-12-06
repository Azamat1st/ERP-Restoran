import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { products } from './catalog';
import { money, pk, ts } from './columns';
import { users } from './identity';
import { documents } from './ledger';

// Модуль `sales` (третий круг, САЛОМ): покупатели, их цены и книга долга покупателя.
// Справочник `customers` правится (каждое изменение — в change_log, entity 'customer'); цены и книга долга — только на вставку (триггер).

export const customers = pgTable('customers', {
  id: pk(),
  name: text('name').notNull(),
  /** Имя без регистра и лишних пробелов: ключ уникальности. */
  nameNorm: text('name_norm').notNull().unique(),
  inn: text('inn'),
  phone: text('phone'),
  note: text('note'),
  /** Срок оплаты после приёмки покупателем, дней (заготовка — 7, «Открытые места»). */
  paymentDays: integer('payment_days').notNull().default(7),
  isActive: boolean('is_active').notNull().default(true),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  check('customers_payment_days_check', sql`${t.paymentDays} BETWEEN 0 AND 365`),
  // По ИНН банк подставляет покупателя к оплате: два покупателя с одним ИНН сделали бы подсказку неоднозначной.
  uniqueIndex('customers_inn_uq').on(t.inn).where(sql`${t.inn} IS NOT NULL`),
]);

/** ⊘ Цены покупателю: строка на товар в пакете утверждения; `price = null` — снято с продажи. Действует последняя строка с `valid_from ≤ дата`. */
export const customerPrices = pgTable('customer_prices', {
  id: pk(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  productId: uuid('product_id').notNull().references(() => products.id),
  price: money('price'),
  /** 'YYYY-MM-DD' в поясе бизнеса. */
  validFrom: text('valid_from').notNull(),
  /** Ключ идемпотентности пакета: одно «Утвердить цены» — одни строки. */
  batchKey: text('batch_key').notNull(),
  approvedBy: uuid('approved_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  index('customer_prices_at_idx').on(t.customerId, t.productId, t.validFrom.desc(), t.createdAt.desc()),
  index('customer_prices_batch_idx').on(t.batchKey),
]);

export const CUSTOMER_DEBT_KINDS = ['shipment', 'correction', 'payment', 'adjustment'] as const;
export type CustomerDebtKind = (typeof CUSTOMER_DEBT_KINDS)[number];
export const CUSTOMER_DEBT_SOURCES = ['sale', 'bank_line', 'manual'] as const;
export type CustomerDebtSource = (typeof CUSTOMER_DEBT_SOURCES)[number];

/** ⊘ Книга долга покупателя: долг = SUM(amount_delta); «+» — долг растёт (приёмка отгрузки), «−» — гасится (оплата из банка). */
export const customerDebtEntries = pgTable('customer_debt_entries', {
  id: pk(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  kind: text('kind').$type<CustomerDebtKind>().notNull(),
  amountDelta: money('amount_delta').notNull(),
  saleDocumentId: uuid('sale_document_id').references(() => documents.id),
  sourceKind: text('source_kind').$type<CustomerDebtSource>().notNull(),
  sourceId: text('source_id').notNull(),
  revision: integer('revision').notNull().default(1),
  businessDate: text('business_date').notNull(),
  dueDate: text('due_date'),
  reason: text('reason'),
  /** Одна запись на причину: повтор — та же запись. */
  dedupeKey: text('dedupe_key').notNull().unique(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  index('customer_debt_entries_customer_idx').on(t.customerId, t.businessDate),
  index('customer_debt_entries_sale_idx').on(t.saleDocumentId),
]);
