import { index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { users } from './identity';
import { legalEntities } from './moneyRefs';
import { employees } from './payroll';

/** Загруженный файл 1С с официальной частью зарплаты ИП за месяц (M-79). Для месяца действует последний файл ИП; тот же файл (sha256) — повтор. */
export const officialPayFiles = pgTable('official_pay_files', {
  id: pk(),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  month: text('month').notNull(),
  sha256: text('sha256').notNull(),
  fileName: text('file_name'),
  rowsTotal: integer('rows_total').notNull(),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [uniqueIndex('official_pay_files_sha_uq').on(t.legalEntityId, t.month, t.sha256), index('official_pay_files_month_idx').on(t.legalEntityId, t.month)]);

/**
 * Строка файла 1С: «на карту», НДФЛ, взносы по сотруднику. `employeeId` пуст, пока строка не сопоставлена (по ИНН, затем по ФИО);
 * «разобрать» (`resolveOfficialRow`) заполняет его один раз — это единственное изменение строки.
 */
export const officialPayRows = pgTable('official_pay_rows', {
  id: pk(),
  fileId: uuid('file_id').notNull().references(() => officialPayFiles.id),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  month: text('month').notNull(),
  rowNo: integer('row_no').notNull(),
  fullName: text('full_name').notNull(),
  employeeInn: text('employee_inn'),
  cardAmount: money('card_amount').notNull(),
  ndfl: money('ndfl').notNull(),
  contributions: money('contributions').notNull(),
  employeeId: uuid('employee_id').references(() => employees.id),
  resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id),
  resolvedAt: ts('resolved_at'),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('official_pay_rows_file_idx').on(t.fileId), index('official_pay_rows_emp_idx').on(t.month, t.employeeId)]);
