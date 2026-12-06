import { boolean, date, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pk, ts } from './columns';
import { files } from './files';
import { users } from './identity';
import { employees } from './payroll';

export type HrDocKind = 'passport' | 'patent' | 'migration_card' | 'contract';
export type ContractPeriodKind = 'start' | 'extension';

/**
 * Кадровый документ сотрудника (M-87, M-101). Файл — через модуль `files` (цель `hr_document`); у договора и патента файла может
 * ещё не быть, пока бухгалтер ведёт даты. Даты патента (`valid_to` — конец патента, `patent_pay_due` — «оплачен по») правятся
 * на месте, каждая правка — событие `hr_document` в `entity_events`.
 */
export const hrDocuments = pgTable('hr_documents', {
  id: pk(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  kind: text('kind').$type<HrDocKind>().notNull(),
  fileId: uuid('file_id').references(() => files.id),
  consentGiven: boolean('consent_given').notNull().default(false),
  validTo: date('valid_to', { mode: 'string' }),
  patentPayDue: date('patent_pay_due', { mode: 'string' }),
  patentRegion: text('patent_region'),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('hr_documents_emp_idx').on(t.employeeId, t.kind)]);

/** ⊘ Период трудового договора; `to_date` пусто — бессрочный. Продление — новая строка `extension`, прежние остаются. */
export const contractPeriods = pgTable('contract_periods', {
  id: pk(),
  hrDocumentId: uuid('hr_document_id').notNull().references(() => hrDocuments.id),
  kind: text('kind').$type<ContractPeriodKind>().notNull(),
  fromDate: date('from_date', { mode: 'string' }).notNull(),
  toDate: date('to_date', { mode: 'string' }),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').unique(),
  createdAt: ts('created_at').notNull(),
}, (t) => [index('contract_periods_doc_idx').on(t.hrDocumentId)]);
