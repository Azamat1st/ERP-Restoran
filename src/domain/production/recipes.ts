// Рецепты (техкарты) производственного цеха (часть A1, решения 5.1–5.2, В10): правит учредитель, приёмщик цеха видит.
// Справочник, не журнал: строки при сохранении заменяются целиком, каждое изменение — в change_log (entity 'recipe').
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { products, recipeLines, recipes } from '@/db/schema';
import { recordChange } from '@/domain/catalog/internal';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { can } from '@/domain/identity/permissions';
import { seesMoney } from '@/domain/ledger/access';
import { baseQty, loadProducts } from '@/domain/movement';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { BaseUnit, Ctx, Id, Money, Qty, Result } from '@/domain/platform/types';
import { getValuationPrices } from '@/domain/purchasing/prices';
import { invalid, qtySchema, unitSchema, uuid } from './common';
import { RECIPE_LINES_MAX, type RecipeInput, type RecipeView } from './types';

const NOTE_MAX = 500;
const PRODUCT_TAKEN_INDEX = 'recipes_active_product_uq';
const recipeSchema = z.object({ idempotencyKey: uuid, id: uuid.nullish().transform((v) => v ?? null), productId: uuid, outputQty: qtySchema, outputUnit: unitSchema,
  lines: z.array(z.object({ productId: uuid, qty: qtySchema, unit: unitSchema })).min(1, 'production.recipe.err.noLines')
    .max(RECIPE_LINES_MAX, 'production.recipe.err.tooManyLines'),
  note: z.string().trim().max(NOTE_MAX).nullish().transform((s) => s || null) });
type Parsed = z.infer<typeof recipeSchema>;
/** Рецепт к записи: выход и строки — в базовой единице товара. */
type Saved = { productId: Id; outputQty: Qty; note: string | null; lines: { productId: Id; qty: Qty }[] };
type ProductRow = { id: Id; name: string; unit: BaseUnit };
type RecipeRow = typeof recipes.$inferSelect;

const productTaken = (): Result<never> => err('CONFLICT', 'production.recipe.err.productTaken', { fields: { productId: 'production.recipe.err.productTaken' } });

async function productsOf(tx: Tx, ids: Id[]): Promise<Map<Id, ProductRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ id: products.id, name: products.name, unit: products.baseUnit }).from(products).where(inArray(products.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Выпуск существует; строки — разные, не равны выпуску (решение 5.2). Количества — по единице товара: упаковка переводится в базовую
 * (`baseQty` — toBaseQty + qtyError, как у операций точки), чужая упаковка — `errors.field.invalid`.
 */
function shapeOf(s: Parsed, prods: Awaited<ReturnType<typeof loadProducts>>): Result<Saved> {
  const out = prods.get(s.productId);
  if (!out) return invalid({ productId: 'production.recipe.err.productMissing' });
  const fields: Record<string, string> = {};
  const output = baseQty(out, { qty: s.outputQty, unit: s.outputUnit });
  if (!output.ok) fields.outputQty = output.key;
  const seen = new Set<Id>();
  const lines: Saved['lines'] = [];
  s.lines.forEach((l, i) => {
    const p = prods.get(l.productId);
    const key = `lines.${i}.productId`;
    const q = p ? baseQty(p, l) : null;
    if (l.productId === s.productId) fields[key] = 'production.recipe.err.lineIsOutput';
    else if (seen.has(l.productId)) fields[key] = 'production.recipe.err.lineRepeat';
    else if (!q) fields[key] = 'production.recipe.err.productMissing';
    else if (!q.ok) fields[`lines.${i}.qty`] = q.key;
    else lines.push({ productId: l.productId, qty: q.qty });
    seen.add(l.productId);
  });
  return output.ok && Object.keys(fields).length === 0 ? ok({ productId: s.productId, outputQty: output.qty, note: s.note, lines }) : invalid(fields);
}

/** Состав рецептов одним запросом: строки по порядку с именем и единицей товара. */
async function viewsOf(tx: Tx, ctx: Ctx, rows: RecipeRow[]): Promise<RecipeView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const lines = await tx.select({ recipeId: recipeLines.recipeId, productId: recipeLines.productId, qty: recipeLines.qty, name: products.name, unit: products.baseUnit })
    .from(recipeLines).innerJoin(products, eq(products.id, recipeLines.productId)).where(inArray(recipeLines.recipeId, ids)).orderBy(asc(recipeLines.lineNo));
  const outs = await productsOf(tx, [...new Set(rows.map((r) => r.productId))]);
  const withMoney = seesMoney(ctx.actor);
  const prices = withMoney ? await getValuationPrices(tx, { productIds: lines.map((l) => l.productId), at: ctx.now }) : new Map<Id, Money | null>();
  return rows.map((r) => {
    const own = lines.filter((l) => l.recipeId === r.id);
    const out = outs.get(r.productId);
    const cost = own.reduce<number | null>((sum, l) => { const p = prices.get(l.productId) ?? null; return sum === null || p === null ? null : sum + l.qty * p; }, 0);
    return { id: r.id, productId: r.productId, productName: out?.name ?? '', unit: out?.unit ?? 'pcs', outputQty: r.outputQty, note: r.note, isActive: r.isActive,
      lines: own.map((l) => ({ productId: l.productId, productName: l.name, unit: l.unit, qty: l.qty })), updatedAt: r.updatedAt.toISOString(),
      ...(withMoney ? { estUnitCost: cost === null || own.length === 0 ? null : Math.round(cost / r.outputQty) } : {}) };
  });
}

/** Рецепты по имени выпуска (recipe.view): приёмщик цеха и учредитель; управляющий и гл. бухгалтер — FORBIDDEN. */
export async function listRecipes(ctx: Ctx, input: { activeOnly?: boolean } = {}): Promise<Result<RecipeView[]>> {
  if (!can(ctx.actor, 'recipe.view')) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const rows = await tx.select().from(recipes).where(input.activeOnly ? eq(recipes.isActive, true) : undefined);
    const views = await viewsOf(tx, ctx, rows);
    return ok(views.sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.productName.localeCompare(b.productName, 'ru')));
  });
}

/** Один рецепт с составом; estUnitCost — только ролям с деньгами товара. */
export async function getRecipe(ctx: Ctx, input: { id: Id }): Promise<Result<RecipeView>> {
  if (!can(ctx.actor, 'recipe.view')) return err('FORBIDDEN');
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const rows = await tx.select().from(recipes).where(eq(recipes.id, parsed.data.id));
    const [view] = await viewsOf(tx, ctx, rows);
    return view ? ok(view) : err('NOT_FOUND');
  });
}

const snapshotOf = (s: Saved, isActive: boolean) =>
  ({ productId: s.productId, outputQty: s.outputQty, note: s.note, isActive, lines: s.lines.map((l) => ({ productId: l.productId, qty: l.qty })) });

async function linesOf(tx: Tx, id: Id): Promise<{ productId: Id; qty: number }[]> {
  return tx.select({ productId: recipeLines.productId, qty: recipeLines.qty }).from(recipeLines).where(eq(recipeLines.recipeId, id)).orderBy(asc(recipeLines.lineNo));
}

async function writeLines(tx: Tx, id: Id, lines: Saved['lines']): Promise<void> {
  await tx.delete(recipeLines).where(eq(recipeLines.recipeId, id));
  await tx.insert(recipeLines).values(lines.map((l, i) => ({ recipeId: id, lineNo: i + 1, productId: l.productId, qty: l.qty })));
}

async function otherActive(tx: Tx, productId: Id, exceptId: Id): Promise<boolean> {
  const [row] = await tx.select({ id: recipes.id }).from(recipes).where(and(eq(recipes.productId, productId), eq(recipes.isActive, true), ne(recipes.id, exceptId)));
  return Boolean(row);
}

async function write(tx: Tx, ctx: Ctx, input: Parsed): Promise<Result<{ id: Id }>> {
  const id = input.id ?? idempotentId('recipe', ctx.actor.userId, input.idempotencyKey);
  const [existing] = await tx.select().from(recipes).where(eq(recipes.id, id)).for('update');
  if (!input.id && existing) return { ok: true, data: { id }, replayed: true };
  if (input.id && !existing) return err('NOT_FOUND');
  const shaped = shapeOf(input, await loadProducts(tx, [input.productId, ...input.lines.map((l) => l.productId)]));
  if (!shaped.ok) return shaped;
  const s = shaped.data;
  const active = existing?.isActive ?? true;
  if (active && (await otherActive(tx, s.productId, id))) return productTaken();
  const audit = { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'recipe' as const, entityId: id };
  if (existing) {
    const before = snapshotOf({ ...existing, lines: await linesOf(tx, id) }, existing.isActive);
    await tx.update(recipes).set({ productId: s.productId, outputQty: s.outputQty, note: s.note, updatedAt: ctx.now, updatedBy: ctx.actor.userId }).where(eq(recipes.id, id));
    await writeLines(tx, id, s.lines);
    await recordChange(tx, { ...audit, action: 'update', before, after: snapshotOf(s, existing.isActive) });
  } else {
    await tx.insert(recipes).values({ id, productId: s.productId, outputQty: s.outputQty, note: s.note, isActive: true,
      createdAt: ctx.now, createdBy: ctx.actor.userId, updatedAt: ctx.now, updatedBy: ctx.actor.userId });
    await writeLines(tx, id, s.lines);
    await recordChange(tx, { ...audit, action: 'create', before: null, after: snapshotOf(s, true) });
  }
  return ok({ id });
}

/** Создать или исправить рецепт (recipe.manage — учредитель). Второй действующий рецепт на товар — CONFLICT; повтор ключа — replayed. */
export async function saveRecipe(ctx: Ctx, input: RecipeInput): Promise<Result<{ id: Id }>> {
  if (!can(ctx.actor, 'recipe.manage')) return err('FORBIDDEN');
  const parsed = recipeSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  try {
    return await withTx((tx) => write(tx, ctx, parsed.data));
  } catch (error) {
    if (uniqueViolation(error)?.constraint === PRODUCT_TAKEN_INDEX) return productTaken();
    throw error;
  }
}

/** Убрать или вернуть рецепт. Вернуть, когда у товара уже есть другой действующий, — CONFLICT. */
export async function setRecipeActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'recipe.manage')) return err('FORBIDDEN');
  const parsed = z.object({ id: uuid, active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { id, active } = parsed.data;
  try {
    return await withTx(async (tx) => {
      const [row] = await tx.select().from(recipes).where(eq(recipes.id, id)).for('update');
      if (!row) return err('NOT_FOUND');
      if (row.isActive === active) return ok(undefined);
      if (active && (await otherActive(tx, row.productId, id))) return productTaken();
      await tx.update(recipes).set({ isActive: active, updatedAt: ctx.now, updatedBy: ctx.actor.userId }).where(eq(recipes.id, id));
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'recipe', entityId: id, action: active ? 'activate' : 'deactivate',
        before: { isActive: row.isActive }, after: { isActive: active } });
      return ok(undefined);
    });
  } catch (error) {
    if (uniqueViolation(error)?.constraint === PRODUCT_TAKEN_INDEX) return productTaken();
    throw error;
  }
}

/**
 * Действующий рецепт с составом — для выпуска (внутренняя). Шапка FOR SHARE: незаписанная правка (saveRecipe держит её FOR UPDATE)
 * дописывается до чтения строк, и снимок в `created` не смешивает выход одной версии со строками другой.
 */
export async function activeRecipeOf(tx: Tx, id: Id): Promise<{ row: RecipeRow; lines: { productId: Id; qty: number }[] } | null> {
  const [row] = await tx.select().from(recipes).where(and(eq(recipes.id, id), eq(recipes.isActive, true))).for('share');
  return row ? { row, lines: await linesOf(tx, id) } : null;
}
