import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, integer, jsonb, numeric, pgTable, primaryKey, text, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { BaseUnit, CexKind, LocationType } from '../../domain/platform/types';
import { money, pk, qty, ts } from './columns';

export const settings = pgTable(
  'settings',
  {
    id: integer('id').primaryKey().default(1),
    timezone: text('timezone').notNull(),
    currencyCode: text('currency_code').notNull(),
    currencySymbol: text('currency_symbol').notNull(),
    thresholds: jsonb('thresholds').$type<Record<string, number>>().notNull(),
    updatedAt: ts('updated_at').notNull(),
    updatedBy: uuid('updated_by'),
  },
  (t) => [check('settings_single_row', sql`${t.id} = 1`)],
);

export const locations = pgTable('locations', {
  id: pk(),
  name: text('name').notNull().unique(),
  type: text('type').$type<LocationType>().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  isPlaceholderName: boolean('is_placeholder_name').notNull().default(false),
  /** Денежные поля точки (M-7): режим смен single | day_night, есть ли ККТ, управляющий (ссылка проверяется доменом). */
  shiftMode: text('shift_mode').notNull().default('single'),
  hasCashRegister: boolean('has_cash_register').notNull().default(false),
  managerUserId: uuid('manager_user_id'),
  /** Вид цеха (круг 3, R01): есть ровно у точки типа `cex`. */
  cexKind: text('cex_kind').$type<CexKind>(),
  createdAt: ts('created_at').notNull(),
}, (t) => [
  check('locations_cex_kind_only_cex', sql`(${t.type} = 'cex') = (${t.cexKind} IS NOT NULL)`),
  check('locations_cex_kind_valid', sql`${t.cexKind} IN ('meat', 'production')`),
]);

export const products = pgTable('products', {
  id: pk(),
  name: text('name').notNull(),
  nameNorm: text('name_norm').notNull().unique(),
  groupName: text('group_name'),
  baseUnit: text('base_unit').$type<BaseUnit>().notNull(),
  packUnits: jsonb('pack_units').$type<{ name: string; factor: number }[]>().notNull().default([]),
  isMeat: boolean('is_meat').notNull().default(false),
  hasPieces: boolean('has_pieces').notNull().default(false),
  supplyLocationId: uuid('supply_location_id').references(() => locations.id),
  isActive: boolean('is_active').notNull().default(true),
  needsReview: boolean('needs_review').notNull().default(false),
  /** Часть туши (круг 3, В3): из какого сырья и норма выхода, % от веса сырья; оба заданы или оба пусты. */
  cutFromProductId: uuid('cut_from_product_id').references((): AnyPgColumn => products.id),
  yieldPct: numeric('yield_pct', { precision: 5, scale: 2, mode: 'number' }),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
}, (t) => [
  check('products_yield_pct_range', sql`${t.yieldPct} > 0 AND ${t.yieldPct} <= 100`),
  check('products_cut_pair', sql`(${t.cutFromProductId} IS NULL) = (${t.yieldPct} IS NULL)`),
]);

export const minStock = pgTable(
  'min_stock',
  {
    productId: uuid('product_id').notNull().references(() => products.id),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    minQty: qty('min_qty').notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.locationId] })],
);

export const suppliers = pgTable('suppliers', {
  id: pk(),
  name: text('name').notNull(),
  nameNorm: text('name_norm').notNull().unique(),
  phone: text('phone'),
  note: text('note'),
  /** Денежные поля поставщика (M-7); ИП по умолчанию проверяет домен (ссылка без внешнего ключа: справочник ИП в модуле money). */
  inn: text('inn'),
  kind: text('kind').notNull().default('regular'),
  debtLimit: money('debt_limit'),
  paymentDelayDays: integer('payment_delay_days'),
  defaultLegalEntityId: uuid('default_legal_entity_id'),
  isActive: boolean('is_active').notNull().default(true),
  needsReview: boolean('needs_review').notNull().default(false),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by'),
});

/** Предпросмотр импорта товаров; живёт час. */
export const importPreviews = pgTable('import_previews', {
  id: pk(),
  createdBy: uuid('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
  rows: jsonb('rows').notNull(),
  summary: jsonb('summary').notNull(),
});

/** ⊘ Журнал изменений справочников, настроек и людей — только вставка. */
export const changeLog = pgTable('change_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: ts('at').notNull(),
  actorUserId: uuid('actor_user_id'),
  entity: text('entity').notNull(),
  entityId: text('entity_id').notNull(),
  action: text('action').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
});
