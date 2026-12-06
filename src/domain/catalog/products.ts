import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { locations, products } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import { BASE_UNITS, type Ctx, type Id, type Result } from '@/domain/platform/types';
import { fieldError, forbidden, idempotencyKeySchema, nameSchema, uuid } from './common';
import { recordChange } from './internal';
import { displayName, normName } from './normalize';
import { MAX_PACK_UNITS, PRODUCT_NAME_MAX, SOURCE_LOCATION_TYPES, YIELD_PCT_MAX, YIELD_PCT_MIN, type Product, type ProductInput } from './types';
import { QTY_MAX } from './units';

const nameTaken = () => fieldError('name', 'catalog.product.nameTaken');
const fieldsSchema = z.object({
  name: nameSchema(PRODUCT_NAME_MAX),
  group: z.string().max(60, 'errors.field.invalid').nullable().transform((v) => (v ? displayName(v) || null : null)),
  baseUnit: z.enum(BASE_UNITS),
  packUnits: z.array(z.object({
    name: nameSchema(40),
    factor: z.number('errors.field.number').positive('errors.field.zero').max(QTY_MAX, 'errors.field.tooLarge'),
  })).max(MAX_PACK_UNITS, 'catalog.product.packLimit'),
  isMeat: z.boolean(),
  hasPieces: z.boolean(),
  supplyLocationId: uuid.nullable(),
  cutFromProductId: uuid.nullish().transform((v) => v ?? null),
  yieldPct: z.number('errors.field.number').nullish().transform((v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100)),
});

export const toProduct = (row: typeof products.$inferSelect): Product => ({
  id: row.id, name: row.name, group: row.groupName, baseUnit: row.baseUnit, packUnits: row.packUnits, isMeat: row.isMeat,
  hasPieces: row.hasPieces, supplyLocationId: row.supplyLocationId, isActive: row.isActive, needsReview: row.needsReview,
  cutFromProductId: row.cutFromProductId, yieldPct: row.yieldPct,
});
const toColumns = (p: ProductInput) => ({
  name: p.name, nameNorm: normName(p.name), groupName: p.group, baseUnit: p.baseUnit, packUnits: p.packUnits,
  isMeat: p.isMeat, hasPieces: p.hasPieces, supplyLocationId: p.supplyLocationId,
  cutFromProductId: p.cutFromProductId ?? null, yieldPct: p.yieldPct ?? null,
});
const snapshot = (p: ProductInput) => ({ name: p.name, group: p.group, baseUnit: p.baseUnit, packUnits: p.packUnits, isMeat: p.isMeat, hasPieces: p.hasPieces,
  supplyLocationId: p.supplyLocationId, cutFromProductId: p.cutFromProductId ?? null, yieldPct: p.yieldPct ?? null });

/** Цепочка «из какого сырья» вверх от `from` доходит до `target` — сохранение замкнуло бы цикл (A → B → A, A → B → C → A). */
async function cutChainReaches(tx: Tx, from: Id, target: Id): Promise<boolean> {
  const res = await tx.execute(sql`WITH RECURSIVE up(id) AS (
      SELECT ${from}::uuid UNION SELECT p.cut_from_product_id FROM products p JOIN up ON p.id = up.id WHERE p.cut_from_product_id IS NOT NULL)
    SELECT 1 FROM up WHERE id = ${target}::uuid LIMIT 1`);
  return res.rows.length > 0;
}

/**
 * Часть туши (В3): «из какого сырья» и норма выхода заданы вместе; часть и сырьё — в кг; часть ≠ сырью; цепочка без циклов;
 * сумма норм активных частей одного сырья не выше 100 % (`meta.sum`).
 */
async function checkCut(tx: Tx, p: ProductInput, exceptId?: Id): Promise<Result<never> | null> {
  const from = p.cutFromProductId ?? null;
  const pct = p.yieldPct ?? null;
  if ((from === null) !== (pct === null)) return fieldError(from === null ? 'cutFromProductId' : 'yieldPct', 'catalog.product.cutPair');
  if (from === null || pct === null) return null;
  if (pct < YIELD_PCT_MIN || pct > YIELD_PCT_MAX) return fieldError('yieldPct', 'catalog.product.yieldRange');
  if (from === exceptId) return fieldError('cutFromProductId', 'catalog.product.cutSelf');
  // Строка сырья под FOR UPDATE: два одновременных сохранения частей одного сырья читают сумму норм по очереди и не дают > 100 %.
  const [raw] = await tx.select({ unit: products.baseUnit }).from(products).where(eq(products.id, from)).for('update');
  if (!raw) return fieldError('cutFromProductId', 'catalog.product.cutFromInvalid');
  if (p.baseUnit !== 'kg' || raw.unit !== 'kg') return fieldError('cutFromProductId', 'catalog.product.cutOnlyKg');
  if (exceptId && (await cutChainReaches(tx, from, exceptId))) return fieldError('cutFromProductId', 'catalog.product.cutCycle');
  const where = [eq(products.cutFromProductId, from), eq(products.isActive, true)];
  if (exceptId) where.push(ne(products.id, exceptId));
  const [others] = await tx.select({ sum: sql<string | null>`sum(${products.yieldPct})` }).from(products).where(and(...where));
  const sum = Math.round((Number(others?.sum ?? 0) + pct) * 100) / 100;
  if (sum > YIELD_PCT_MAX) {
    return err('VALIDATION', 'catalog.product.yieldOver100', { fields: { yieldPct: 'catalog.product.yieldOver100' }, meta: { sum } });
  }
  return null;
}

/** Правила, которые зависят от нескольких полей и от базы: «штуки и вес» у кг, упаковки без повторов, «откуда» и имя. */
async function checkProduct(tx: Tx, p: ProductInput, exceptId?: Id): Promise<Result<never> | null> {
  if (p.hasPieces && p.baseUnit !== 'kg') return fieldError('hasPieces', 'catalog.product.piecesOnlyKg');
  const packNames = p.packUnits.map((u) => normName(u.name));
  if (new Set(packNames).size !== packNames.length) return fieldError('packUnits', 'catalog.product.packDuplicate');
  if (p.supplyLocationId) {
    const [loc] = await tx.select().from(locations).where(eq(locations.id, p.supplyLocationId));
    if (!loc || !loc.isActive || !SOURCE_LOCATION_TYPES.includes(loc.type)) return fieldError('supplyLocationId', 'catalog.product.supplyInvalid');
  }
  const where = [eq(products.nameNorm, normName(p.name))];
  if (exceptId) where.push(ne(products.id, exceptId));
  if ((await tx.select({ id: products.id }).from(products).where(and(...where))).length > 0) return nameTaken();
  return checkCut(tx, p, exceptId);
}

export async function listProducts(ctx: Ctx, input: { activeOnly?: boolean }): Promise<Result<Product[]>> {
  const query = getDb().select().from(products);
  const rows = await (input?.activeOnly ? query.where(eq(products.isActive, true)) : query).orderBy(asc(products.name));
  return ok(rows.map(toProduct));
}

/** Админ заводит товар; закупщик быстро добавляет его из закупки с пометкой «проверить» (история 11). */
export async function createProduct(ctx: Ctx, input: ProductInput & { idempotencyKey: string }): Promise<Result<{ id: Id }>> {
  const isAdmin = can(ctx.actor, 'catalog.manage');
  if (!isAdmin && !can(ctx.actor, 'catalog.quick_add')) return forbidden();
  const parsed = fieldsSchema.extend({ idempotencyKey: idempotencyKeySchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, ...data } = parsed.data;
  const id = idempotentId('product', ctx.actor.userId, idempotencyKey);
  const replay = { ok: true as const, data: { id }, replayed: true };
  try {
    return await withTx(async (tx) => {
      if ((await tx.select({ id: products.id }).from(products).where(eq(products.id, id))).length > 0) return replay;
      const problem = await checkProduct(tx, data);
      if (problem) return problem;
      await tx.insert(products).values({ id, ...toColumns(data), needsReview: !isAdmin, createdAt: ctx.now, createdBy: ctx.actor.userId });
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'product', entityId: id, action: 'create', before: null,
        after: { ...snapshot(data), needsReview: !isAdmin } });
      return ok({ id });
    });
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique?.constraint === 'products_pkey') return replay;
    if (unique) return nameTaken();
    throw error;
  }
}

/** Правка админом снимает «проверить». Переименование не трогает историю: старое имя — в журнале изменений. */
export async function updateProduct(ctx: Ctx, input: { id: Id } & Partial<ProductInput>): Promise<Result<void>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = fieldsSchema.partial().extend({ id: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { id, ...patch } = parsed.data;
  try {
    return await withTx(async (tx) => {
      const [row] = await tx.select().from(products).where(eq(products.id, id));
      if (!row) return err('NOT_FOUND');
      const current = toProduct(row);
      const next: ProductInput = { ...snapshot(current), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
      const problem = await checkProduct(tx, next, id);
      if (problem) return problem;
      await tx.update(products).set({ ...toColumns(next), needsReview: false }).where(eq(products.id, id));
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'product', entityId: id, action: 'update',
        before: { ...snapshot(current), needsReview: current.needsReview }, after: { ...snapshot(next), needsReview: false } });
      return ok(undefined);
    });
  } catch (error) {
    if (uniqueViolation(error)) return nameTaken();
    throw error;
  }
}

export async function setProductActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ id: uuid, active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [row] = await tx.select().from(products).where(eq(products.id, parsed.data.id));
    if (!row) return err('NOT_FOUND');
    if (parsed.data.active && !row.isActive) {
      const problem = await checkCut(tx, snapshot(toProduct(row)), row.id); // включённая часть снова входит в сумму норм своего сырья
      if (problem) return problem;
    }
    await tx.update(products).set({ isActive: parsed.data.active }).where(eq(products.id, row.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'product', entityId: row.id,
      action: parsed.data.active ? 'activate' : 'deactivate', before: { isActive: row.isActive }, after: { isActive: parsed.data.active } });
    return ok(undefined);
  });
}
