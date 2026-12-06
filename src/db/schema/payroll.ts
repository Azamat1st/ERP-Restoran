import { bigserial, date, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid, boolean, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type {
  DebtKind, EmployeeRequestKind, EmployeeRequestStatus, EmployeeStatus, EmploymentKind, PercentBase, RateKind,
} from '../../domain/payroll/types';
import { locations } from './catalog';
import { money, pk, ts } from './columns';
import { users, workers } from './identity';
import { legalEntities } from './moneyRefs';

/**
 * Сотрудник (M.3.2). Карта и паспорт хранятся только хэшем (ловят «мёртвые души», наружу не выходят); номер телефона — нормализованный.
 * ИП-работодатель — внешний ключ на справочник ИП (`legal_entities`).
 */
export const employees = pgTable(
  'employees',
  {
    id: pk(),
    fullName: text('full_name').notNull(),
    phoneNorm: text('phone_norm'),
    position: text('position').notNull(),
    employment: text('employment').$type<EmploymentKind>().notNull(),
    employerLegalEntityId: uuid('employer_legal_entity_id').references(() => legalEntities.id),
    citizenship: text('citizenship'),
    workBasis: text('work_basis'),
    conditions: text('conditions'),
    cardHash: text('card_hash'),
    passportHash: text('passport_hash'),
    inn: text('inn'),
    hireDate: date('hire_date', { mode: 'string' }),
    status: text('status').$type<EmployeeStatus>().notNull(),
    userId: uuid('user_id').references(() => users.id).unique(),
    workerId: uuid('worker_id').references(() => workers.id).unique(),
    dismissedAt: ts('dismissed_at'),
    dismissalReason: text('dismissal_reason'),
    mvdNotifiedOn: date('mvd_notified_on', { mode: 'string' }),
    createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('employees_phone_idx').on(t.phoneNorm), index('employees_card_idx').on(t.cardHash), index('employees_passport_idx').on(t.passportHash)],
);

/** ⊘ Назначение на точку «с месяца»; `location_id` = null — «Офис». Перевод отменяет строка с `cancels_id`. */
export const employeeAssignments = pgTable('employee_assignments', {
  id: pk(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  locationId: uuid('location_id').references(() => locations.id),
  fromMonth: text('from_month').notNull(),
  cancelsId: uuid('cancels_id').references((): AnyPgColumn => employeeAssignments.id),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('employee_assignments_emp_idx').on(t.employeeId), uniqueIndex('employee_assignments_cancels_uq').on(t.cancelsId)]);

/** ⊘ Ставка «действует с»; прошлое не переписывается: новая ставка — новая строка, старые видны в «Архиве ставок». */
export const employeeRates = pgTable('employee_rates', {
  id: pk(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  kind: text('kind').$type<RateKind>().notNull(),
  amount: money('amount'),
  percent: numeric('percent', { precision: 6, scale: 2, mode: 'number' }),
  percentBase: text('percent_base').$type<PercentBase>(),
  normDays: integer('norm_days'),
  effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id),
  requestId: uuid('request_id'),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('employee_rates_emp_idx').on(t.employeeId, t.effectiveFrom)]);

/** Заявка на приём, ставку, перевод, условия: submitted → checked (гл. бухгалтер) → approved (учредитель) | returned | rejected. События — entity_events. */
export const employeeRequests = pgTable('employee_requests', {
  id: pk(),
  kind: text('kind').$type<EmployeeRequestKind>().notNull(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  payload: jsonb('payload').notNull(),
  status: text('status').$type<EmployeeRequestStatus>().notNull(),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  checkedByUserId: uuid('checked_by_user_id').references(() => users.id),
  checkedAt: ts('checked_at'),
  decidedByUserId: uuid('decided_by_user_id').references(() => users.id),
  decidedAt: ts('decided_at'),
  comment: text('comment'),
  /** Проверка пропущена, потому что роль гл. бухгалтера пуста (M-2). */
  roleVacant: boolean('role_vacant').notNull().default(false),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('employee_requests_status_idx').on(t.status)]);

/** ⊘ Табель: действует последняя запись дня сотрудника. `closed_edit` — запись гл. бухгалтера в закрытом месяце. */
export const timesheetEntries = pgTable('timesheet_entries', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  locationId: uuid('location_id').references(() => locations.id),
  workDate: date('work_date', { mode: 'string' }).notNull(),
  shifts: integer('shifts').notNull(),
  hours: numeric('hours', { precision: 5, scale: 2, mode: 'number' }).notNull(),
  pieces: integer('pieces').notNull().default(0),
  reason: text('reason'),
  closedEdit: boolean('closed_edit').notNull().default(false),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  uniqueIndex('timesheet_entries_key_uq').on(t.idempotencyKey, t.employeeId, t.workDate),
  index('timesheet_entries_loc_idx').on(t.locationId, t.workDate),
  index('timesheet_entries_emp_idx').on(t.employeeId, t.workDate),
]);

/** ⊘ Долги сотрудников: долг = SUM(amount_delta). `dedupe_key` делает внутренние записи (касса, приёмка) безопасными к повтору. */
export const employeeDebtEntries = pgTable('employee_debt_entries', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  kind: text('kind').$type<DebtKind>().notNull(),
  amountDelta: money('amount_delta').notNull(),
  shiftId: uuid('shift_id'),
  discrepancyId: uuid('discrepancy_id'),
  sheetId: uuid('sheet_id'),
  comment: text('comment'),
  dedupeKey: text('dedupe_key').unique(),
  idempotencyKey: text('idempotency_key').unique(),
  /** Расчётный месяц зачёта: зачёт, сделанный в следующем месяце, уменьшает долг на начало месяца после него, а не самого месяца. Пусто — действует с `created_at`. */
  effectiveMonth: text('effective_month'),
  authorUserId: uuid('author_user_id').references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('employee_debt_emp_idx').on(t.employeeId)]);

/** ⊘ Кто открывал карточку, ведомость, кадровые документы (M-85). */
export const viewLog = pgTable('view_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  entity: text('entity').notNull(),
  entityId: uuid('entity_id').notNull(),
  at: ts('at').notNull(),
}, (t) => [index('view_log_entity_idx').on(t.entity, t.entityId)]);
