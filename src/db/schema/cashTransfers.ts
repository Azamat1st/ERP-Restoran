import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { users } from './identity';
import { moneyDocs, moneyPlaces } from './money';

// Передачи наличных (M.3.4, cash/transfers): снятие кассы, акт приёма, пересчёт главной кассы. Деньги пишет `money_docs`;
// здесь — слепой пересчёт, ожидаемое по книге, разница и решение по недостаче. `cash_audits` — только вставка (триггер).

/** Одна строка на денежный документ передачи. `counted_*` пишутся до того, как сторона увидит книгу (слепой пересчёт). */
export const cashTransfers = pgTable('cash_transfers', {
  id: pk(),
  moneyDocId: uuid('money_doc_id').notNull().unique().references(() => moneyDocs.id),
  kind: text('kind').$type<'pickup' | 'handover' | 'recount'>().notNull(),
  /** Что насчитал отправитель (при снятии — менеджер кассы у точки). */
  countedBySender: money('counted_by_sender'),
  /** Книга на момент пересчёта: касса точки (снятие), деньги менеджера (акт), главная касса (пересчёт). */
  expectedBook: money('expected_book'),
  /** Разница «насчитано − книга» стороны, которая считала слепо. */
  diff: money('diff'),
  countedByReceiver: money('counted_by_receiver'),
  leftForChange: money('left_for_change'),
  /** Снято по точкам в акте приёма: [{ locationId, amount }]. */
  perLocation: jsonb('per_location'),
  /** Недостача по акту приёма: `pending` → `write_off` | `deduct` (решает учредитель, один шаг). */
  shortageAmount: money('shortage_amount'),
  shortageStatus: text('shortage_status').$type<'pending' | 'write_off' | 'deduct'>(),
  shortageDecidedBy: uuid('shortage_decided_by').references(() => users.id),
  shortageDecidedAt: ts('shortage_decided_at'),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('cash_transfers_kind_idx').on(t.kind)]);

/** ⊘ Пересчёт главной кассы учредителем: что насчитал, что в книге, разница, кто подтвердил. */
export const cashAudits = pgTable('cash_audits', {
  id: pk(),
  moneyDocId: uuid('money_doc_id').notNull().unique().references(() => moneyDocs.id),
  placeId: uuid('place_id').notNull().references(() => moneyPlaces.id),
  counted: money('counted').notNull(),
  book: money('book').notNull(),
  diff: money('diff').notNull(),
  witnessUserId: uuid('witness_user_id').notNull().references(() => users.id),
  revision: integer('revision').notNull().default(1),
  at: ts('at').notNull(),
});
