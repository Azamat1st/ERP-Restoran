import { sql } from 'drizzle-orm';
import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { users } from './identity';
import { moneyDocs } from './money';

// Подотчёт закупщика (M.3.2, payables/advances). Деньги пишет `money_docs` (выдача, возврат) и движения места «подотчёт»;
// здесь — жизненный цикл: выдано → получено → отчитался → проверено → закрыто. Меняется только статус и даты (entity_events).

export const ADVANCE_STATUSES = ['issued', 'received', 'reported', 'checked', 'closed'] as const;
export type AdvanceStatus = (typeof ADVANCE_STATUSES)[number];
export const ADVANCE_SOURCES = ['main_cash', 'bank_account', 'compensation'] as const;
export type AdvanceSource = (typeof ADVANCE_SOURCES)[number];

export const advances = pgTable('advances', {
  id: pk(),
  purchaserUserId: uuid('purchaser_user_id').notNull().references(() => users.id),
  /** Документ выдачи (`advance_issue`): деньги идут при «Получил». */
  moneyDocId: uuid('money_doc_id').notNull().unique().references(() => moneyDocs.id),
  /** Документ возврата остатка (`advance_return`), если был. */
  returnDocId: uuid('return_doc_id').references(() => moneyDocs.id),
  /** Выдача «компания должна закупщику» по перерасходу, созданная при проверке. */
  compensationDocId: uuid('compensation_doc_id').references(() => moneyDocs.id),
  amount: money('amount').notNull(),
  source: text('source').$type<AdvanceSource>().notNull(),
  status: text('status').$type<AdvanceStatus>().notNull(),
  issuedAt: ts('issued_at').notNull(),
  receivedAt: ts('received_at'),
  reportedAt: ts('reported_at'),
  checkedBy: uuid('checked_by').references(() => users.id),
  checkedAt: ts('checked_at'),
  closedAt: ts('closed_at'),
}, (t) => [
  index('advances_purchaser_idx').on(t.purchaserUserId, t.status),
  // у закупщика не больше одного незакрытого подотчёта (M.3.4)
  uniqueIndex('advances_one_open_uq').on(t.purchaserUserId).where(sql`status <> 'closed'`),
]);

/** Личный лимит подотчёта закупщика; нет строки — `advanceDefaultLimit` из настроек. Только вставка новых значений: действует последнее. */
export const advanceLimits = pgTable('advance_limits', {
  id: pk(),
  purchaserUserId: uuid('purchaser_user_id').notNull().references(() => users.id),
  limit: money('limit').notNull(),
  setBy: uuid('set_by').notNull().references(() => users.id),
  setAt: ts('set_at').notNull(),
}, (t) => [index('advance_limits_purchaser_idx').on(t.purchaserUserId, t.setAt)]);
