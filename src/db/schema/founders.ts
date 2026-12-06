import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { bankLines } from './bank';
import { locations } from './catalog';
import { users } from './identity';
import { legalEntities } from './moneyRefs';

// Плановые платежи и поступления платёжного календаря (M-66): то, чего нет в данных (налоги ИП, аренда, разовое).
// Строка гасится связью со строкой выписки (`settled_bank_line_id`); отмена — с причиной. Деньги не двигает.
export const PLANNED_PAYMENT_DIRECTIONS = ['out', 'in'] as const;
export type PlannedPaymentDirection = (typeof PLANNED_PAYMENT_DIRECTIONS)[number];
export const PLANNED_PAYMENT_STATUSES = ['open', 'settled', 'cancelled'] as const;
export type PlannedPaymentStatus = (typeof PLANNED_PAYMENT_STATUSES)[number];

export const plannedPayments = pgTable('planned_payments', {
  id: pk(),
  direction: text('direction').$type<PlannedPaymentDirection>().notNull(),
  /** Дата платежа в поясе бизнеса, `YYYY-MM-DD`. */
  dueDate: text('due_date').notNull(),
  amount: money('amount').notNull(),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  /** Точка платежа (R49); `null` — вся сеть (так же все записи до таска 20). Прогноз точки берёт только свои. */
  locationId: uuid('location_id').references(() => locations.id),
  title: text('title').notNull(),
  status: text('status').$type<PlannedPaymentStatus>().notNull().default('open'),
  settledBankLineId: uuid('settled_bank_line_id').references(() => bankLines.id),
  settledAt: ts('settled_at'),
  settledBy: uuid('settled_by').references(() => users.id),
  cancelledAt: ts('cancelled_at'),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  cancelReason: text('cancel_reason'),
  idempotencyKey: text('idempotency_key').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  uniqueIndex('planned_payments_key_uq').on(t.idempotencyKey),
  uniqueIndex('planned_payments_line_uq').on(t.settledBankLineId),
  index('planned_payments_due_idx').on(t.status, t.dueDate),
]);

/**
 * ⊘ Доли учредителей (R51, В5): одна установка — строки с общим `set_id`, по строке на учредителя, доля в базисных пунктах (100 % = 10 000).
 * Для месяца M действует установка с наибольшими (`from_month ≤ M`, `created_at`): новые доли не переписывают прошлые месяцы. Только вставка.
 */
export const founderShares = pgTable('founder_shares', {
  id: pk(),
  setId: uuid('set_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  shareBp: integer('share_bp').notNull(),
  /** С какого месяца, `YYYY-MM`. */
  fromMonth: text('from_month').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
}, (t) => [
  uniqueIndex('founder_shares_key_uq').on(t.idempotencyKey, t.userId),
  index('founder_shares_month_idx').on(t.fromMonth, t.createdAt),
  check('founder_shares_bp_check', sql`${t.shareBp} between 0 and 10000`),
]);
