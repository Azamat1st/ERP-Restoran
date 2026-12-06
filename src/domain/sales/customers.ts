// Справочник покупателей (решения 12, 18 части A2B): гл. бухгалтер и учредитель заводят, правят и отключают; каждое изменение — в change_log.
import { and, asc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { customers } from '@/db/schema';
import { displayName, normName } from '@/domain/catalog';
import { recordChange } from '@/domain/catalog/internal';
import { can } from '@/domain/identity/permissions';
// лёгкий файл банка без зависимостей: индекс банка зовёт sales (оплата покупателя), обратный импорт индекса дал бы цикл
import { canWorkBank } from '@/domain/bank/access';
import { uniqueViolation } from '@/domain/identity/idempotency';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { saleSourceOf } from './source';
import { CUSTOMER_NAME_MAX, CUSTOMER_PAYMENT_DAYS_DEFAULT, CUSTOMER_PAYMENT_DAYS_MAX, type Customer, type CustomerInput, type SaleCustomerOption } from './types';

type Row = typeof customers.$inferSelect;

const forbidden = () => err('FORBIDDEN');
const fieldError = (field: string, messageKey: string): Result<never> => err('VALIDATION', 'errors.validation', { fields: { [field]: messageKey } });
/** ИНН: только цифры, 9–14 знаков (ИНН и ПИНФЛ); пробелы при вводе убираются. */
const INN_PATTERN = /^\d{9,14}$/;

const text = (max: number) => z.string().max(max, 'errors.field.invalid').nullish().transform((v) => (v ? v.trim() || null : null));
const fieldsSchema = z.object({
  name: z.string().transform(displayName).pipe(z.string().min(1, 'errors.field.required').max(CUSTOMER_NAME_MAX, 'errors.field.invalid')),
  inn: z.string().max(40, 'errors.field.invalid').nullish().transform((v) => (v ? v.replace(/\s+/g, '') || null : null)),
  phone: text(40),
  note: text(500),
  paymentDays: z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(CUSTOMER_PAYMENT_DAYS_MAX, 'errors.field.invalid'),
});
const createSchema = fieldsSchema.extend({
  idempotencyKey: z.string().min(1).max(100),
  paymentDays: fieldsSchema.shape.paymentDays.default(CUSTOMER_PAYMENT_DAYS_DEFAULT),
});
const updateSchema = fieldsSchema.partial().extend({ id: z.uuid('errors.field.invalid') });

const toCustomer = (row: Row): Customer => ({
  id: row.id, name: row.name, inn: row.inn, phone: row.phone, note: row.note, paymentDays: row.paymentDays, isActive: row.isActive,
  createdAt: row.createdAt.toISOString(),
});
const snapshot = (c: Pick<Row, 'name' | 'inn' | 'phone' | 'note' | 'paymentDays'>) =>
  ({ name: c.name, inn: c.inn, phone: c.phone, note: c.note, paymentDays: c.paymentDays });

/** Имя и ИНН уникальны среди покупателей; ИНН — только цифры. Ошибка — VALIDATION с ключом поля. */
async function checkNameAndInn(tx: Tx, data: { name?: string; inn?: string | null }, exceptId?: Id): Promise<Result<never> | null> {
  if (data.inn && !INN_PATTERN.test(data.inn)) return fieldError('inn', 'sales.err.innInvalid');
  const others = exceptId ? [ne(customers.id, exceptId)] : [];
  if (data.name && (await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.nameNorm, normName(data.name)), ...others))).length > 0) {
    return fieldError('name', 'sales.err.nameTaken');
  }
  if (data.inn && (await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.inn, data.inn), ...others))).length > 0) {
    return fieldError('inn', 'sales.err.innTaken');
  }
  return null;
}

/** Гонка двух одинаковых имён или ИНН упирается в уникальный индекс — тот же отказ, что и проверка. */
function takenFrom(error: unknown): Result<never> | null {
  const unique = uniqueViolation(error);
  if (!unique) return null;
  return unique.constraint === 'customers_inn_uq' ? fieldError('inn', 'sales.err.innTaken') : fieldError('name', 'sales.err.nameTaken');
}

/** Справочник покупателей с реквизитами — гл. бухгалтер и учредитель. Для выбора покупателя — `listCustomerOptions`. */
export async function listCustomers(ctx: Ctx, input: { activeOnly?: boolean } = {}): Promise<Result<Customer[]>> {
  if (!can(ctx.actor, 'sales.customers.manage')) return forbidden();
  const query = getDb().select().from(customers);
  const rows = await (input?.activeOnly ? query.where(eq(customers.isActive, true)) : query).orderBy(asc(customers.name));
  return ok(rows.map(toCustomer));
}

/**
 * Действующие покупатели для выбора — только id и имя (ревью 08 №5): точке-источнику отгрузки (`sale.create`, склад и Маркет),
 * разносу банка (`bank.work`: «Оплата от покупателя») и справочнику. Реквизиты и цены этим не открываются.
 */
export async function listCustomerOptions(ctx: Ctx): Promise<Result<SaleCustomerOption[]>> {
  const allowed = can(ctx.actor, 'sales.customers.manage') || canWorkBank(ctx.actor) || Boolean(await saleSourceOf(ctx));
  if (!allowed) return forbidden();
  return ok(await getDb().select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.isActive, true)).orderBy(asc(customers.name)));
}

export async function getCustomer(ctx: Ctx, input: { id: Id }): Promise<Result<Customer>> {
  if (!can(ctx.actor, 'sales.customers.manage')) return forbidden();
  const parsed = z.object({ id: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const [row] = await getDb().select().from(customers).where(eq(customers.id, parsed.data.id));
  return row ? ok(toCustomer(row)) : err('NOT_FOUND');
}

/** Новый покупатель. Повтор ключа тем же автором — тот же покупатель (`replayed`), чужим — CONFLICT. */
export async function createCustomer(ctx: Ctx, input: CustomerInput & { idempotencyKey: string }): Promise<Result<{ id: Id }>> {
  if (!can(ctx.actor, 'sales.customers.manage')) return forbidden();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, ...data } = parsed.data;
  try {
    return await withTx(async (tx) => {
      const [prior] = await tx.select({ id: customers.id, createdBy: customers.createdBy }).from(customers).where(eq(customers.idempotencyKey, idempotencyKey));
      if (prior) {
        return prior.createdBy === ctx.actor.userId ? { ok: true as const, data: { id: prior.id }, replayed: true } : err('CONFLICT', 'ledger.idempotencyKeyTaken');
      }
      const refused = await checkNameAndInn(tx, data);
      if (refused) return refused;
      const [row] = await tx.insert(customers).values({ ...data, nameNorm: normName(data.name), idempotencyKey, createdBy: ctx.actor.userId, createdAt: ctx.now })
        .returning({ id: customers.id });
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'customer', entityId: row.id, action: 'create', before: null,
        after: { ...snapshot(data), isActive: true } });
      return ok({ id: row.id });
    });
  } catch (error) {
    // Два одновременных запроса с одним ключом: второй упирается в уникальный ключ — тому же автору прежний покупатель, чужому CONFLICT.
    if (uniqueViolation(error)?.constraint === 'customers_idempotency_key_unique') return priorByKey(ctx, idempotencyKey);
    const taken = takenFrom(error);
    if (taken) return taken;
    throw error;
  }
}

async function priorByKey(ctx: Ctx, idempotencyKey: string): Promise<Result<{ id: Id }>> {
  const [prior] = await getDb().select({ id: customers.id, createdBy: customers.createdBy }).from(customers).where(eq(customers.idempotencyKey, idempotencyKey));
  if (!prior) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return prior.createdBy === ctx.actor.userId ? { ok: true as const, data: { id: prior.id }, replayed: true } : err('CONFLICT', 'ledger.idempotencyKeyTaken');
}

/** Правка реквизитов: переданные поля меняются, `null` очищает необязательное поле. */
export async function updateCustomer(ctx: Ctx, input: Partial<CustomerInput> & { id: Id }): Promise<Result<void>> {
  if (!can(ctx.actor, 'sales.customers.manage')) return forbidden();
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { id, ...data } = parsed.data;
  try {
    return await withTx(async (tx) => {
      const [row] = await tx.select().from(customers).where(eq(customers.id, id)).for('update');
      if (!row) return err('NOT_FOUND');
      const has = (key: keyof CustomerInput) => input[key] !== undefined;
      const after = {
        name: data.name ?? row.name, inn: has('inn') ? (data.inn ?? null) : row.inn, phone: has('phone') ? (data.phone ?? null) : row.phone,
        note: has('note') ? (data.note ?? null) : row.note, paymentDays: data.paymentDays ?? row.paymentDays,
      };
      const refused = await checkNameAndInn(tx, { name: after.name, inn: after.inn }, row.id);
      if (refused) return refused;
      await tx.update(customers).set({ ...after, nameNorm: normName(after.name) }).where(eq(customers.id, row.id));
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'customer', entityId: row.id, action: 'update', before: snapshot(row), after });
      return ok(undefined);
    });
  } catch (error) {
    const taken = takenFrom(error);
    if (taken) return taken;
    throw error;
  }
}

/** «Отключить» / «Включить»: отключённому покупателю не отгружают, история и долг остаются. */
export async function setCustomerActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'sales.customers.manage')) return forbidden();
  const parsed = z.object({ id: z.uuid('errors.field.invalid'), active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [row] = await tx.select().from(customers).where(eq(customers.id, parsed.data.id)).for('update');
    if (!row) return err('NOT_FOUND');
    if (row.isActive === parsed.data.active) return ok(undefined);
    await tx.update(customers).set({ isActive: parsed.data.active }).where(eq(customers.id, row.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'customer', entityId: row.id,
      action: parsed.data.active ? 'activate' : 'deactivate', before: { isActive: row.isActive }, after: { isActive: parsed.data.active } });
    return ok(undefined);
  });
}

/** Внутренняя для банка: действующий покупатель с этим ИНН (подсказка у строки «Оплата от покупателя»); нет — null. */
export async function customerIdByInn(tx: Tx, inn: string | null): Promise<Id | null> {
  const value = inn?.trim();
  if (!value) return null;
  const [row] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.inn, value), eq(customers.isActive, true))).limit(1);
  return row?.id ?? null;
}
