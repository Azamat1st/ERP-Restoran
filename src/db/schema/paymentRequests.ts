import { index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { locations, suppliers } from './catalog';
import { files } from './files';
import { users } from './identity';
import { expenseArticles, legalEntities } from './moneyRefs';

// Заявки на оплату (M-49 – M-52, M.3.4). Статус меняется командами домена с событием `payment_request`; шаги утверждения — в `approvals`.
export const PAYMENT_REQUEST_STATUSES = ['submitted', 'checked', 'approved', 'sent', 'paid', 'rejected', 'returned', 'cancelled'] as const;
export type PaymentRequestStatus = (typeof PAYMENT_REQUEST_STATUSES)[number];

export const paymentRequests = pgTable('payment_requests', {
  id: pk(),
  number: text('number').notNull(),
  status: text('status').$type<PaymentRequestStatus>().notNull(),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  /** Кому платим: название поставщика или получателя (для не-поставщика — вручную). */
  payeeName: text('payee_name').notNull(),
  payeeInn: text('payee_inn'),
  amount: money('amount').notNull(),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  locationId: uuid('location_id').references(() => locations.id),
  articleId: uuid('article_id').references(() => expenseArticles.id),
  purpose: text('purpose').notNull(),
  dueDate: text('due_date').notNull(),
  invoiceFileId: uuid('invoice_file_id').references(() => files.id),
  /** Накладные поставщика, под которые идёт платёж: [{ invoiceEntryId, amount }]. */
  allocations: jsonb('allocations'),
  idempotencyKey: text('idempotency_key').notNull(),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  sentAt: ts('sent_at'),
  sentByUserId: uuid('sent_by_user_id').references(() => users.id),
  /** Строка выписки, которая оплатила заявку (таск 23/26): только она ставит «оплачена». */
  paidLineId: text('paid_line_id'),
  paidAt: ts('paid_at'),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  uniqueIndex('payment_requests_key_uq').on(t.idempotencyKey),
  uniqueIndex('payment_requests_number_uq').on(t.number),
  index('payment_requests_status_idx').on(t.status, t.dueDate),
  index('payment_requests_entity_idx').on(t.legalEntityId),
]);
