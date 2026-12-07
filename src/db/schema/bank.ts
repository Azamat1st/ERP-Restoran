import { bigint, boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { locations } from './catalog';
import { users } from './identity';
import { bankAccounts, expenseArticles, incomeArticles, legalEntities } from './moneyRefs';

// Банк (M-53 – M-59, M.3.1): выписки, строки, решения, правила разноса. Строки и решения — только вставка (миграция 0036).
export const BANK_LINE_STATUSES = ['posted', 'suggested', 'to_sort', 'possible_duplicate', 'excluded'] as const;
export type BankLineStatus = (typeof BANK_LINE_STATUSES)[number];
export const BANK_DIRECTIONS = ['in', 'out'] as const;
export type BankDirection = (typeof BANK_DIRECTIONS)[number];

export const bankStatements = pgTable('bank_statements', {
  id: pk(),
  bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  periodFrom: text('period_from').notNull(),
  periodTo: text('period_to').notNull(),
  opening: money('opening'),
  totalIn: money('total_in'),
  totalOut: money('total_out'),
  closing: money('closing'),
  format: text('format').notNull(),
  /** sha256 файла: повторная загрузка того же файла даёт тот же результат (`replayed`). */
  fileSha: text('file_sha').notNull(),
  fileName: text('file_name'),
  /** Как прочитана таблица CSV/TSV (`format = 'table'`): `{ encoding, delimiter, headers, mapping }` — по ней подставляется сопоставление следующей выписки счёта. */
  tableMeta: jsonb('table_meta').$type<Record<string, unknown>>(),
  uploadedBy: uuid('uploaded_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [uniqueIndex('bank_statements_sha_uq').on(t.bankAccountId, t.fileSha), index('bank_statements_account_idx').on(t.bankAccountId, t.periodTo)]);

export const bankLines = pgTable('bank_lines', {
  id: pk(),
  statementId: uuid('statement_id').notNull().references(() => bankStatements.id),
  bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  /** Счёт + дата + номер + сумма + направление + ИНН: пересечение выписок не задваивает строки. */
  lineHash: text('line_hash').notNull(),
  date: text('date').notNull(),
  docNumber: text('doc_number'),
  direction: text('direction').$type<BankDirection>().notNull(),
  amount: money('amount').notNull(),
  counterpartyName: text('counterparty_name'),
  counterpartyInn: text('counterparty_inn'),
  counterpartyAccount: text('counterparty_account'),
  purpose: text('purpose'),
  createdAt: ts('created_at').notNull(),
}, (t) => [uniqueIndex('bank_lines_hash_uq').on(t.lineHash), index('bank_lines_statement_idx').on(t.statementId), index('bank_lines_entity_idx').on(t.legalEntityId, t.date)]);

export const bankLineDecisions = pgTable('bank_line_decisions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  lineId: uuid('line_id').notNull().references(() => bankLines.id),
  status: text('status').$type<BankLineStatus>().notNull(),
  flow: text('flow'),
  articleId: uuid('article_id').references(() => expenseArticles.id),
  /** Статья прочего дохода для поступлений (`other_income`); для списаний — `articleId`. */
  incomeArticleId: uuid('income_article_id').references(() => incomeArticles.id),
  locationId: uuid('location_id').references(() => locations.id),
  /** Связи: { requestId, supplierId, allocations, employeeId, pairAccountId, duplicateOf, withoutRequest }. */
  links: jsonb('links'),
  ruleId: uuid('rule_id'),
  /** Ревизия проводки движений строки: каждое решение «проведено» — +1, прежняя обращается. */
  revision: integer('revision').notNull().default(0),
  decidedBy: uuid('decided_by').references(() => users.id),
  note: text('note'),
  at: ts('at').notNull(),
}, (t) => [index('bank_line_decisions_line_idx').on(t.lineId, t.id)]);

export const bankRules = pgTable('bank_rules', {
  id: pk(),
  matchInn: text('match_inn'),
  matchPayee: text('match_payee'),
  matchWords: text('match_words'),
  flow: text('flow').notNull(),
  articleId: uuid('article_id').references(() => expenseArticles.id),
  incomeArticleId: uuid('income_article_id').references(() => incomeArticles.id),
  locationId: uuid('location_id').references(() => locations.id),
  priority: integer('priority').notNull().default(100),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: ts('created_at').notNull(),
});
