import { and, asc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { legalEntities, suppliers } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { fieldError, forbidden, idempotencyKeySchema, nameSchema, optionalText, uuid } from './common';
import { recordChange } from './internal';
import { normName } from './normalize';
import type { Supplier } from './types';

const SUPPLIER_NAME_MAX = 120;
const nameTaken = () => fieldError('name', 'catalog.supplier.nameTaken');
const fieldsSchema = z.object({ name: nameSchema(SUPPLIER_NAME_MAX), phone: optionalText(40), note: optionalText(500) });

const toSupplier = (row: typeof suppliers.$inferSelect): Supplier => ({
  id: row.id, name: row.name, phone: row.phone, note: row.note, isActive: row.isActive, needsReview: row.needsReview,
  inn: row.inn, kind: row.kind as Supplier['kind'], debtLimit: row.debtLimit, paymentDelayDays: row.paymentDelayDays,
  defaultLegalEntityId: row.defaultLegalEntityId,
});

async function nameIsTaken(tx: Tx, name: string, exceptId?: Id): Promise<boolean> {
  const where = [eq(suppliers.nameNorm, normName(name))];
  if (exceptId) where.push(ne(suppliers.id, exceptId));
  return (await tx.select({ id: suppliers.id }).from(suppliers).where(and(...where))).length > 0;
}

export async function listSuppliers(ctx: Ctx, input: { activeOnly?: boolean }): Promise<Result<Supplier[]>> {
  const query = getDb().select().from(suppliers);
  const rows = await (input?.activeOnly ? query.where(eq(suppliers.isActive, true)) : query).orderBy(asc(suppliers.name));
  return ok(rows.map(toSupplier));
}

/** Продавец на рынке — тоже поставщик. Закупщик добавляет из закупки с пометкой «проверить». */
export async function createSupplier(ctx: Ctx, input: { idempotencyKey: string; name: string; phone?: string | null; note?: string | null }): Promise<Result<{ id: Id }>> {
  const isAdmin = can(ctx.actor, 'catalog.manage');
  if (!isAdmin && !can(ctx.actor, 'catalog.quick_add')) return forbidden();
  const parsed = fieldsSchema.extend({ idempotencyKey: idempotencyKeySchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, ...data } = parsed.data;
  const id = idempotentId('supplier', ctx.actor.userId, idempotencyKey);
  const replay = { ok: true as const, data: { id }, replayed: true };
  try {
    return await withTx(async (tx) => {
      if ((await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, id))).length > 0) return replay;
      if (await nameIsTaken(tx, data.name)) return nameTaken();
      await tx.insert(suppliers).values({ id, ...data, nameNorm: normName(data.name), needsReview: !isAdmin, createdAt: ctx.now, createdBy: ctx.actor.userId });
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'supplier', entityId: id, action: 'create', before: null, after: { ...data, needsReview: !isAdmin } });
      return ok({ id });
    });
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique?.constraint === 'suppliers_pkey') return replay;
    if (unique) return nameTaken();
    throw error;
  }
}

export async function updateSupplier(ctx: Ctx, input: { id: Id; name?: string; phone?: string | null; note?: string | null }): Promise<Result<void>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ id: uuid, name: nameSchema(SUPPLIER_NAME_MAX).optional(), phone: optionalText(40), note: optionalText(500) }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  try {
    return await withTx(async (tx) => {
      const [row] = await tx.select().from(suppliers).where(eq(suppliers.id, data.id));
      if (!row) return err('NOT_FOUND');
      if (data.name && (await nameIsTaken(tx, data.name, row.id))) return nameTaken();
      const after = {
        name: data.name ?? row.name, phone: input.phone !== undefined ? data.phone : row.phone, note: input.note !== undefined ? data.note : row.note,
      };
      await tx.update(suppliers).set({ ...after, nameNorm: normName(after.name), needsReview: false }).where(eq(suppliers.id, row.id));
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'supplier', entityId: row.id, action: 'update',
        before: { name: row.name, phone: row.phone, note: row.note, needsReview: row.needsReview }, after: { ...after, needsReview: false } });
      return ok(undefined);
    });
  } catch (error) {
    if (uniqueViolation(error)) return nameTaken();
    throw error;
  }
}

export async function setSupplierActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ id: uuid, active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [row] = await tx.select().from(suppliers).where(eq(suppliers.id, parsed.data.id));
    if (!row) return err('NOT_FOUND');
    await tx.update(suppliers).set({ isActive: parsed.data.active }).where(eq(suppliers.id, row.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'supplier', entityId: row.id,
      action: parsed.data.active ? 'activate' : 'deactivate', before: { isActive: row.isActive }, after: { isActive: parsed.data.active } });
    return ok(undefined);
  });
}

const moneyFieldsSchema = z.object({
  id: uuid, inn: optionalText(12), kind: z.enum(['regular', 'market', 'service']),
  debtLimit: z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(Number.MAX_SAFE_INTEGER).nullish().transform((v) => v ?? null),
  paymentDelayDays: z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(365, 'errors.field.invalid').nullish().transform((v) => v ?? null),
  defaultLegalEntityId: z.uuid('errors.field.invalid').nullish().transform((v) => v ?? null),
});

/** Денежные поля поставщика (M-7): ИНН, тип, лимит долга (копейки), отсрочка (дни), ИП по умолчанию. Гл. бухгалтер и учредитель. */
export async function setSupplierMoneyFields(ctx: Ctx, input: z.input<typeof moneyFieldsSchema>): Promise<Result<void>> {
  if (!can(ctx.actor, 'money.articles.manage')) return forbidden();
  const parsed = moneyFieldsSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const v = parsed.data;
  return withTx(async (tx) => {
    const [row] = await tx.select().from(suppliers).where(eq(suppliers.id, v.id));
    if (!row) return err('NOT_FOUND');
    if (v.defaultLegalEntityId && (await tx.select({ id: legalEntities.id }).from(legalEntities).where(and(eq(legalEntities.id, v.defaultLegalEntityId), eq(legalEntities.isActive, true)))).length === 0) {
      return fieldError('defaultLegalEntityId', 'money.refs.err.refMissing');
    }
    const after = { inn: v.inn, kind: v.kind, debtLimit: v.debtLimit, paymentDelayDays: v.paymentDelayDays, defaultLegalEntityId: v.defaultLegalEntityId };
    await tx.update(suppliers).set(after).where(eq(suppliers.id, row.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'supplier', entityId: row.id, action: 'update',
      before: { inn: row.inn, kind: row.kind, debtLimit: row.debtLimit, paymentDelayDays: row.paymentDelayDays, defaultLegalEntityId: row.defaultLegalEntityId }, after });
    return ok(undefined);
  });
}
