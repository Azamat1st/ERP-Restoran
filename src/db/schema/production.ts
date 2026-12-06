import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { products } from './catalog';
import { pk, qty, ts } from './columns';
import { users } from './identity';

// Модуль `production` (третий круг, часть A1, решение 5.1): рецепты (техкарты) производственного цеха.
// Справочник, не журнал: правится учредителем, каждое изменение — в change_log (entity 'recipe'); строки заменяются целиком.
// Версий нет: выпуск хранит фактический расход и норму в самом документе.

export const recipes = pgTable('recipes', {
  id: pk(),
  productId: uuid('product_id').notNull().references(() => products.id),
  /** Выход по рецепту — в базовой единице товара выпуска. */
  outputQty: qty('output_qty').notNull(),
  note: text('note'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  updatedAt: ts('updated_at').notNull(),
  updatedBy: uuid('updated_by').notNull().references(() => users.id),
}, (t) => [
  check('recipes_output_positive', sql`${t.outputQty} > 0`),
  // один действующий рецепт на товар
  uniqueIndex('recipes_active_product_uq').on(t.productId).where(sql`${t.isActive}`),
]);

export const recipeLines = pgTable('recipe_lines', {
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  lineNo: integer('line_no').notNull(),
  productId: uuid('product_id').notNull().references(() => products.id),
  qty: qty('qty').notNull(),
}, (t) => [
  primaryKey({ columns: [t.recipeId, t.lineNo] }),
  check('recipe_lines_qty_positive', sql`${t.qty} > 0`),
]);
