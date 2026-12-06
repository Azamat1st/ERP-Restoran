import { index, integer, jsonb, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { money, pk, ts } from './columns';
import { locations } from './catalog';
import { users } from './identity';
import { legalEntities } from './moneyRefs';

// Сверки эквайринга и неделя банка (M-60, M-61). Обе таблицы — только вставка (триггеры в миграции `card_recon_append_only`).
export const CARD_RECON_KINDS = ['terminal', 'aggregator', 'encashment'] as const;
export type CardReconKind = (typeof CARD_RECON_KINDS)[number];

/** ⊘ Сверка за неделю: объект (терминал, агрегатор или инкассация точки) + неделя; пересверка — новая ревизия. */
export const cardReconciliations = pgTable('card_reconciliations', {
  id: pk(),
  /** `<вид>:<id объекта>` — ключ объекта сверки: терминал, агрегатор или точка инкассации. */
  subjectKey: text('subject_key').notNull(),
  kind: text('kind').$type<CardReconKind>().notNull(),
  legalEntityId: uuid('legal_entity_id').notNull().references(() => legalEntities.id),
  locationId: uuid('location_id').references(() => locations.id),
  weekStart: text('week_start').notNull(),
  revision: integer('revision').notNull(),
  /** Карта (доставка, инкассация) за неделю по отчётам дня, копейки. */
  expectedGross: money('expected_gross').notNull(),
  commission: money('commission').notNull(),
  /** Зачислено по выписке: сумма выбранных строк. */
  received: money('received').notNull(),
  /** received − (expectedGross − commission). */
  diff: money('diff').notNull(),
  withinTolerance: integer('within_tolerance').notNull(),
  lineIds: jsonb('line_ids').$type<string[]>().notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [uniqueIndex('card_reconciliations_rev_uq').on(t.subjectKey, t.weekStart, t.revision), uniqueIndex('card_reconciliations_key_uq').on(t.createdBy, t.idempotencyKey),
  index('card_reconciliations_week_idx').on(t.weekStart, t.legalEntityId)]);

/** ⊘ Закрытие недели банка: строка на ИП (бухгалтер) и одна без ИП (гл. бухгалтер, последним). */
export const bankWeekClosures = pgTable('bank_week_closures', {
  id: pk(),
  weekStart: text('week_start').notNull(),
  legalEntityId: uuid('legal_entity_id').references(() => legalEntities.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull(),
}, (t) => [unique('bank_week_closures_uq').on(t.weekStart, t.legalEntityId).nullsNotDistinct()]);
