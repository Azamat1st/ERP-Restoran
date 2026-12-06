import { bigserial, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { AdjustmentKind, AdjustmentStatus, PayoutChannel, SheetStatus } from '../../domain/payroll/sheet/types';
import { locations } from './catalog';
import { money, pk, ts } from './columns';
import { users } from './identity';
import { employees } from './payroll';

/** Ведомость точки или «Офиса» за месяц (M-78). Меняются только статус, ревизия (+1) и отметки проверки и утверждения — триггер. */
export const payrollSheets = pgTable('payroll_sheets', {
  id: pk(),
  /** Точка или `office`. */
  scopeKey: text('scope_key').notNull(),
  locationId: uuid('location_id').references(() => locations.id),
  month: text('month').notNull(),
  status: text('status').$type<SheetStatus>().notNull(),
  currentRevision: integer('current_revision').notNull(),
  lastReason: text('last_reason'),
  checkedByUserId: uuid('checked_by_user_id').references(() => users.id),
  checkedAt: ts('checked_at'),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id),
  approvedAt: ts('approved_at'),
  createdAt: ts('created_at').notNull(),
}, (t) => [uniqueIndex('payroll_sheets_scope_month_uq').on(t.scopeKey, t.month)]);

/** ⊘ Снимок строки ведомости на каждом переходе статуса (ревизия + статус). */
export const payrollSheetLines = pgTable('payroll_sheet_lines', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  sheetId: uuid('sheet_id').notNull().references(() => payrollSheets.id),
  revision: integer('revision').notNull(),
  status: text('status').$type<SheetStatus>().notNull(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  accrued: money('accrued').notNull(),
  advances: money('advances').notNull(),
  paid: money('paid').notNull(),
  offset: money('offset').notNull(),
  toPay: money('to_pay').notNull(),
  debtStart: money('debt_start').notNull(),
  carry: money('carry').notNull(),
  reason: text('reason'),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('payroll_sheet_lines_sheet_idx').on(t.sheetId, t.revision)]);

/** Премия, доплата, штраф, удержание… с основанием. `amount` — модуль; знак даёт вид (у `correction` — своя). Переходы — entity_events. */
export const payrollAdjustments = pgTable('payroll_adjustments', {
  id: pk(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  locationId: uuid('location_id').references(() => locations.id),
  month: text('month').notNull(),
  kind: text('kind').$type<AdjustmentKind>().notNull(),
  amount: money('amount').notNull(),
  reason: text('reason').notNull(),
  status: text('status').$type<AdjustmentStatus>().notNull(),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('payroll_adjustments_month_idx').on(t.month, t.employeeId)]);

/** Выплата зарплаты (карта или наличные). Пишет таск выплат; ведомость читает активные. */
export const payrollPayouts = pgTable('payroll_payouts', {
  id: pk(),
  sheetId: uuid('sheet_id').references(() => payrollSheets.id),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  month: text('month').notNull(),
  channel: text('channel').$type<PayoutChannel>().notNull(),
  amount: money('amount').notNull(),
  legalEntityId: uuid('legal_entity_id'),
  moneyDocId: uuid('money_doc_id'),
  status: text('status').$type<'active' | 'cancelled'>().notNull(),
  cancelReason: text('cancel_reason'),
  signatureReceivedAt: ts('signature_received_at'),
  signatureByUserId: uuid('signature_by_user_id').references(() => users.id),
  /** Откуда деньги: главная касса (выдача по ведомости) или банк (платёж по строке выписки). */
  source: text('source').notNull().default('main_cash'),
  authorUserId: uuid('author_user_id').references(() => users.id),
  idempotencyKey: text('idempotency_key').unique(),
  cancelledByUserId: uuid('cancelled_by_user_id').references(() => users.id),
  cancelledAt: ts('cancelled_at'),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('payroll_payouts_month_idx').on(t.month, t.employeeId)]);

/** Увольнение и окончательный расчёт (M-84): готовит гл. бухгалтер, утверждает учредитель. Меняются только статус и отметки решения; переходы — entity_events. */
export const employeeDismissals = pgTable('employee_dismissals', {
  id: pk(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  dismissalDate: text('dismissal_date').notNull(),
  /** Код причины (`DISMISS_REASONS`), не фраза. */
  reasonCode: text('reason_code').notNull(),
  comment: text('comment'),
  debtDecision: text('debt_decision').notNull(),
  /** Строки окончательного расчёта официальному: [{ kind, amount, reason }]. */
  finalLines: jsonb('final_lines').$type<{ kind: AdjustmentKind; amount: number; reason: string }[]>().notNull(),
  status: text('status').$type<'proposed' | 'approved' | 'rejected'>().notNull(),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  decidedByUserId: uuid('decided_by_user_id').references(() => users.id),
  decidedAt: ts('decided_at'),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('employee_dismissals_employee_idx').on(t.employeeId)]);
