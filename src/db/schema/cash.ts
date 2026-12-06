import { boolean, check, date, index, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { locations } from './catalog';
import { money, pk, ts } from './columns';
import { users } from './identity';
import { employees } from './payroll';
import { cardTerminals, cashRegisters, deliveryAggregators, expenseArticles, incomeArticles } from './moneyRefs';

// Ежедневный отчёт и смена точки (M.3.2, cash). Строки смены, Z-отчёты, подтверждения PIN и недостачи — только вставка
// (триггеры 0017); у `shifts` защищены счёт открытия и закрытия, ревизия растёт ровно на 1.

/** Отчёт дня точки: один на точку и дату по поясу бизнеса. Статус: draft → submitted → checked → closed. */
export const dailyReports = pgTable('daily_reports', {
  id: pk(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  businessDate: date('business_date', { mode: 'string' }).notNull(),
  status: text('status').$type<'draft' | 'submitted' | 'checked' | 'closed'>().notNull().default('draft'),
  submittedAt: ts('submitted_at'),
  checkedAt: ts('checked_at'),
  checkedBy: uuid('checked_by').references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [unique('daily_reports_point_day').on(t.locationId, t.businessDate)]);

export const shifts = pgTable('shifts', {
  id: pk(),
  reportId: uuid('report_id').notNull().references(() => dailyReports.id),
  kind: text('kind').$type<'day' | 'night' | 'single'>().notNull(),
  status: text('status').$type<'open' | 'submitted' | 'not_worked'>().notNull().default('open'),
  /** Режим ввода (R17): `full` — полная смена, `day_total` — итог дня двумя суммами. Пишется при вставке и не меняется (`erp_shifts_guard`). */
  entryMode: text('entry_mode').$type<'full' | 'day_total'>().notNull().default('full'),
  currentRevision: integer('current_revision').notNull().default(1),
  /** Принято при открытии (слепой пересчёт) и сдано прошлой сменой (книга кассы на открытии). */
  openedCount: money('opened_count'),
  handedOver: money('handed_over'),
  openedBy: uuid('opened_by').notNull().references(() => users.id),
  openedAt: ts('opened_at').notNull(),
  /** Пересчёт закрытия пишется один раз; ожидаемая и разница считаются после него. */
  closingCount: money('closing_count'),
  closingCountedAt: ts('closing_counted_at'),
  expectedClosing: money('expected_closing'),
  diff: money('diff'),
  diffComment: text('diff_comment'),
  secondSignerWorkerId: uuid('second_signer_worker_id'),
  secondSignerUserId: uuid('second_signer_user_id').references(() => users.id),
  notWorkedReason: text('not_worked_reason'),
  clientSubmittedAt: ts('client_submitted_at'),
  submittedAt: ts('submitted_at'),
  submittedBy: uuid('submitted_by').references(() => users.id),
  submitKey: text('submit_key').unique(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  unique('shifts_report_kind').on(t.reportId, t.kind),
  check('shifts_kind_check', sql`${t.kind} in ('day','night','single')`),
  check('shifts_entry_mode_check', sql`${t.entryMode} in ('full','day_total')`),
]);

/** Черновик открытой смены: то, что управляющий уже внёс на форме, но ещё не сдал. */
export const shiftDrafts = pgTable('shift_drafts', {
  shiftId: uuid('shift_id').primaryKey().references(() => shifts.id),
  payload: jsonb('payload').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** ⊘ Строки смены: действует ревизия `current_revision`. */
export const shiftLines = pgTable('shift_lines', {
  id: pk(),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  revision: integer('revision').notNull(),
  kind: text('kind').$type<'revenue_cash' | 'revenue_card' | 'revenue_delivery' | 'refund' | 'discount' | 'expense' | 'advance' | 'cash_move'>().notNull(),
  cashRegisterId: uuid('cash_register_id').references(() => cashRegisters.id),
  terminalId: uuid('terminal_id').references(() => cardTerminals.id),
  aggregatorId: uuid('aggregator_id').references(() => deliveryAggregators.id),
  amount: money('amount').notNull(),
  commission: money('commission').notNull().default(0),
  articleId: uuid('article_id').references(() => expenseArticles.id),
  payee: text('payee'),
  supplierId: uuid('supplier_id'),
  paidBy: text('paid_by').$type<'cash' | 'debt'>(),
  refundMethod: text('refund_method').$type<'cash' | 'card'>(),
  reason: text('reason'),
  employeeId: uuid('employee_id').references(() => employees.id),
  payrollMonth: text('payroll_month'),
  moveKind: text('move_kind'),
  /** Статья прочего дохода у движения кассы «прочий доход» (M-16); «Аренда (доход)» сюда не попадает. */
  incomeArticleId: uuid('income_article_id').references(() => incomeArticles.id),
  pinConfirmed: boolean('pin_confirmed').notNull().default(false),
  overLimitAck: boolean('over_limit_ack').notNull().default(false),
  photoFileId: uuid('photo_file_id'),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('shift_lines_shift_idx').on(t.shiftId, t.revision)]);

/** ⊘ Z-отчёт по ККТ за смену: номер, чеки, нарастающий итог, фото. */
export const zReports = pgTable('z_reports', {
  id: pk(),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  revision: integer('revision').notNull(),
  cashRegisterId: uuid('cash_register_id').notNull().references(() => cashRegisters.id),
  zNumber: integer('z_number'),
  checksCount: integer('checks_count'),
  cumulativeTotal: money('cumulative_total'),
  photoFileId: uuid('photo_file_id').notNull(),
  createdAt: ts('created_at').notNull(),
}, (t) => [unique('z_reports_shift_register_rev').on(t.shiftId, t.revision, t.cashRegisterId)]);

/** ⊘ PIN работника подтвердил получение аванса на телефоне управляющего (M-15): сдача смены ставит строке «подтверждено PIN». */
export const shiftPinConfirmations = pgTable('shift_pin_confirmations', {
  id: pk(),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  workerId: uuid('worker_id').notNull(),
  at: ts('at').notNull(),
}, (t) => [index('shift_pin_confirmations_idx').on(t.shiftId, t.employeeId)]);

/** Недостача кассы смены: до решения в расходы не входит. `pending` → `write_off` | `deduct`. */
export const cashShortages = pgTable('cash_shortages', {
  id: pk(),
  shiftId: uuid('shift_id').notNull().unique().references(() => shifts.id),
  amount: money('amount').notNull(),
  status: text('status').$type<'pending' | 'write_off' | 'deduct'>().notNull(),
  employeeId: uuid('employee_id').references(() => employees.id),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  comment: text('comment'),
  createdAt: ts('created_at').notNull(),
});
