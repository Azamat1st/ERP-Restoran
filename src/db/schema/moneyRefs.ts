import { boolean, check, date, index, integer, numeric, pgTable, text, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { locations } from './catalog';
import { money, pk, ts } from './columns';
import { users } from './identity';

// Справочники денег (M.3.2). Id новой записи выводится из ключа идемпотентности (idempotentId), своей колонки ключа нет.
// Записи с операциями не удаляются: «Не работает» = is_active=false. `commission_rates` — только вставка (триггер 0012).

export const legalEntities = pgTable('legal_entities', {
  id: pk(),
  name: text('name').notNull(),
  inn: text('inn'),
  taxRegime: text('tax_regime'),
  /** Бухгалтер по ИП: область `legalEntityIds` в `Actor`. */
  accountantUserId: uuid('accountant_user_id').references(() => users.id),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
}, (t) => [index('legal_entities_accountant_idx').on(t.accountantUserId)]);

export const bankAccounts = pgTable('bank_accounts', {
  id: pk(),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  bank: text('bank').notNull(),
  accountNumber: text('account_number').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

export const cashRegisters = pgTable('cash_registers', {
  id: pk(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  name: text('name').notNull(),
  hasCumulativeTotal: boolean('has_cumulative_total').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

export const cardTerminals = pgTable('card_terminals', {
  id: pk(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
  /** Код для сверки с выпиской банка. */
  reconCode: text('recon_code'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
}, (t) => [
  // Один терминал на (точка, ИП, код сверки): двойной терминал дал бы двойную комиссию и сверку. Пустой код тоже считается значением.
  unique('card_terminals_site_code_unique').on(t.locationId, t.legalEntityId, t.reconCode).nullsNotDistinct(),
]);

export const deliveryAggregators = pgTable('delivery_aggregators', {
  id: pk(),
  name: text('name').notNull().unique(),
  /** Как агрегатор назван в назначении платежа выписки. */
  payeeMatch: text('payee_match'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

/** ⊘ Комиссия с даты начала: прошлые смены считаются по ставке на свою дату. Терминал или агрегатор — ровно одно. */
export const commissionRates = pgTable('commission_rates', {
  id: pk(),
  terminalId: uuid('terminal_id').references(() => cardTerminals.id),
  aggregatorId: uuid('aggregator_id').references(() => deliveryAggregators.id),
  pct: numeric('pct', { precision: 6, scale: 3, mode: 'number' }).notNull(),
  effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
}, (t) => [
  check('commission_rates_one_target', sql`(${t.terminalId} IS NULL) <> (${t.aggregatorId} IS NULL)`),
  unique('commission_rates_terminal_from').on(t.terminalId, t.effectiveFrom),
  unique('commission_rates_aggregator_from').on(t.aggregatorId, t.effectiveFrom),
]);

/** ИП точки: у точки может быть несколько, один основной. */
export const locationLegalEntities = pgTable('location_legal_entities', {
  id: pk(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  isPrimary: boolean('is_primary').notNull().default(false),
  createdAt: ts('created_at').notNull(),
}, (t) => [unique('location_legal_entities_pair').on(t.locationId, t.legalEntityId)]);

export const expenseArticles = pgTable('expense_articles', {
  id: pk(),
  name: text('name').notNull(),
  parentId: uuid('parent_id').references((): AnyPgColumn => expenseArticles.id),
  /** «Общий — делится по выручке». */
  isGeneral: boolean('is_general').notNull().default(false),
  /** Порог суммы, с которого нужно фото чека; null — фото не требуется. */
  receiptPhotoMin: money('receipt_photo_min'),
  /** Системная статья: есть сразу, не отключается, не переименовывается. */
  systemCode: text('system_code').unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

export const incomeArticles = pgTable('income_articles', {
  id: pk(),
  name: text('name').notNull(),
  /** null — доход сети. */
  locationId: uuid('location_id').references(() => locations.id),
  legalEntityId: uuid('legal_entity_id').references(() => legalEntities.id),
  recurrence: text('recurrence').notNull().default('none'),
  expectedAmount: money('expected_amount'),
  dayOfMonth: integer('day_of_month'),
  isRent: boolean('is_rent').notNull().default(false),
  tenant: text('tenant'),
  premises: text('premises'),
  contractFrom: date('contract_from', { mode: 'string' }),
  contractTo: date('contract_to', { mode: 'string' }),
  systemCode: text('system_code').unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

export const expenseTemplates = pgTable('expense_templates', {
  id: pk(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  articleId: uuid('article_id').notNull().references(() => expenseArticles.id),
  label: text('label').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

/** План выручки: одна строка на точку и месяц (`YYYY-MM`), правка — перезапись суммы. */
export const revenuePlans = pgTable('revenue_plans', {
  id: pk(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
  month: text('month').notNull(),
  amount: money('amount').notNull(),
  updatedAt: ts('updated_at').notNull(),
  updatedBy: uuid('updated_by'),
}, (t) => [unique('revenue_plans_location_month').on(t.locationId, t.month)]);
