// Цены покупателю (решение 14 части A2B): утверждает только учредитель, строками на вставку с датой начала.
// Действующая цена на дату — одно правило `customerPricesAt`: последняя строка с `valid_from ≤ дата`, затем по `created_at`.
import { eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { customerPrices, customers, products, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { err, localDateIn, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { BaseUnit, Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { valuationPriceSql } from '@/domain/purchasing/prices';
import { getCustomer } from './customers';
import { CUSTOMER_PRICE_LINES_MAX, type CustomerPriceLine, type CustomerPriceProduct, type CustomerPrices } from './types';

const fieldError = (field: string, messageKey: string): Result<never> => err('VALIDATION', 'errors.validation', { fields: { [field]: messageKey } });
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');
const setSchema = z.object({
  idempotencyKey: z.string().min(1).max(100),
  customerId: z.uuid('errors.field.invalid'),
  validFrom: localDate,
  lines: z.array(z.object({
    productId: z.uuid('errors.field.invalid'),
    price: z.number().int('errors.field.invalid').positive('errors.field.invalid').max(Number.MAX_SAFE_INTEGER).nullable(),
  })).min(1, 'errors.field.required').max(CUSTOMER_PRICE_LINES_MAX, 'errors.field.invalid'),
});

type PriceRow = { product_id: string; price: string | number | null; valid_from: string; created_at: Date | string; approved_by_name: string | null };
const toMoney = (v: unknown): Money | null => (v === null || v === undefined ? null : Math.round(Number(v)));
const iso = (v: Date | string) => new Date(v).toISOString();

/**
 * Внутренняя: действующие цены покупателя на дату (`YYYY-MM-DD` в поясе бизнеса). В ответе только товары с ценой:
 * нет строки или последняя строка `null` («снято с продажи») — товара в карте нет.
 */
export async function customerPricesAt(tx: Tx, args: { customerId: Id; productIds: readonly Id[]; date: LocalDate }): Promise<Map<Id, Money>> {
  if (args.productIds.length === 0) return new Map();
  const res = await tx.execute(sql`SELECT DISTINCT ON (cp_p.product_id) cp_p.product_id, cp_p.price FROM customer_prices cp_p
    WHERE cp_p.customer_id = ${args.customerId}::uuid AND cp_p.valid_from <= ${args.date}
      AND cp_p.product_id IN (${sql.join(args.productIds.map((id) => sql`${id}::uuid`), sql`, `)})
    ORDER BY cp_p.product_id, cp_p.valid_from DESC, cp_p.created_at DESC`);
  const prices = new Map<Id, Money>();
  for (const row of res.rows as { product_id: string; price: unknown }[]) {
    const price = toMoney(row.price);
    if (price !== null) prices.set(row.product_id, price);
  }
  return prices;
}

/** «Утвердить цены»: пакет строк с датой начала не раньше сегодня. Повтор ключа тем же автором — `replayed`, чужим — CONFLICT. */
export async function setCustomerPrices(ctx: Ctx, input: z.input<typeof setSchema>): Promise<Result<{ count: number }>> {
  if (!can(ctx.actor, 'sales.prices.manage')) return err('FORBIDDEN');
  const parsed = setSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const v = parsed.data;
  const productIds = v.lines.map((l) => l.productId);
  const { timezone } = await getSettings();
  return withTx(async (tx) => {
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, v.customerId)).for('update');
    if (!customer) return err('NOT_FOUND');
    // Повтор ключа отвечает прежним результатом раньше проверок ввода: вчерашнее «Утвердить» сегодня — replayed, а не pastPrice (ревью 07).
    const [prior] = await tx.select({ approvedBy: customerPrices.approvedBy }).from(customerPrices).where(eq(customerPrices.batchKey, v.idempotencyKey)).limit(1);
    if (prior) {
      if (prior.approvedBy !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
      const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(customerPrices).where(eq(customerPrices.batchKey, v.idempotencyKey));
      return { ok: true as const, data: { count }, replayed: true };
    }
    if (new Set(productIds).size !== productIds.length) return fieldError('lines', 'sales.err.duplicateProduct');
    if (v.validFrom < localDateIn(ctx.now, timezone)) return fieldError('validFrom', 'sales.err.pastPrice');
    const known = await tx.select({ id: products.id }).from(products).where(inArray(products.id, productIds));
    if (known.length !== productIds.length) return fieldError('lines', 'sales.err.productMissing');
    await tx.insert(customerPrices).values(v.lines.map((l) => ({
      customerId: v.customerId, productId: l.productId, price: l.price, validFrom: v.validFrom, batchKey: v.idempotencyKey,
      approvedBy: ctx.actor.userId, createdAt: ctx.now,
    })));
    return ok({ count: v.lines.length });
  });
}

/** Активные товары с закупочной — ценой оценки на сейчас (одно правило `valuationPriceSql`). */
async function productsWithPurchasePrice(now: Date): Promise<CustomerPriceProduct[]> {
  const res = await getDb().execute(sql`SELECT p.id, p.name, p.base_unit, vp.price FROM products p
    LEFT JOIN LATERAL (${valuationPriceSql(sql`p.id`, sql`${now.toISOString()}::timestamptz`)}) vp ON true
    WHERE p.is_active ORDER BY p.name`);
  return (res.rows as { id: string; name: string; base_unit: BaseUnit; price: unknown }[])
    .map((r) => ({ id: r.id, name: r.name, baseUnit: r.base_unit, purchasePrice: toMoney(r.price) }));
}

/** Сегодняшняя цена и ближайшая будущая по каждому товару, у которого есть строки цен. */
function linesOf(rows: PriceRow[], names: Map<Id, { name: string; baseUnit: BaseUnit }>, today: LocalDate): CustomerPriceLine[] {
  const byProduct = new Map<Id, PriceRow[]>();
  for (const row of rows) byProduct.set(row.product_id, [...(byProduct.get(row.product_id) ?? []), row]);
  const lines: CustomerPriceLine[] = [];
  for (const [productId, list] of byProduct) {
    const current = list.find((r) => r.valid_from <= today) ?? null;
    const future = list.filter((r) => r.valid_from > today);
    const upcoming = future.length > 0 ? future[future.length - 1] : null; // ближайшая дата (список по убыванию)
    const shown = upcoming ?? current;
    if (!shown || (toMoney(current?.price) === null && (!upcoming || toMoney(upcoming.price) === null))) continue;
    const product = names.get(productId);
    lines.push({
      productId, productName: product?.name ?? '', baseUnit: product?.baseUnit ?? 'pcs',
      price: toMoney(current?.price), validFrom: current?.valid_from ?? null,
      upcoming: upcoming ? { price: toMoney(upcoming.price), validFrom: upcoming.valid_from } : null,
      approvedByName: shown.approved_by_name, approvedAt: iso(shown.created_at),
    });
  }
  return lines.sort((a, b) => a.productName.localeCompare(b.productName, 'ru'));
}

/** Экран цен: учредитель и гл. бухгалтер видят; правит и видит закупочную только учредитель. */
export async function getCustomerPrices(ctx: Ctx, input: { customerId: Id }): Promise<Result<CustomerPrices>> {
  // Своё право, не через getCustomer: точке-источнику отгрузки список покупателей открыт, цены — нет (ревью 07).
  if (!can(ctx.actor, 'sales.customers.manage')) return err('FORBIDDEN');
  const customer = await getCustomer(ctx, { id: input?.customerId });
  if (!customer.ok) return customer;
  const { timezone } = await getSettings();
  const today = localDateIn(ctx.now, timezone);
  // Строки по убыванию: на каждый товар — последняя на каждую дату первой; будущие — в начале списка.
  const res = await getDb().execute(sql`SELECT DISTINCT ON (cp.product_id, cp.valid_from) cp.product_id, cp.price, cp.valid_from, cp.created_at, u.full_name AS approved_by_name
    FROM customer_prices cp LEFT JOIN users u ON u.id = cp.approved_by
    WHERE cp.customer_id = ${customer.data.id}::uuid
    ORDER BY cp.product_id, cp.valid_from DESC, cp.created_at DESC`);
  const rows = res.rows as PriceRow[];
  const productIds = [...new Set(rows.map((r) => r.product_id))];
  const names = new Map<Id, { name: string; baseUnit: BaseUnit }>();
  if (productIds.length > 0) {
    for (const p of await getDb().select({ id: products.id, name: products.name, baseUnit: products.baseUnit }).from(products).where(inArray(products.id, productIds))) {
      names.set(p.id, { name: p.name, baseUnit: p.baseUnit as BaseUnit });
    }
  }
  const [last] = await getDb().select({ at: customerPrices.createdAt, byName: users.fullName }).from(customerPrices)
    .leftJoin(users, eq(users.id, customerPrices.approvedBy)).where(eq(customerPrices.customerId, customer.data.id))
    .orderBy(sql`${customerPrices.createdAt} DESC`).limit(1);
  const canEdit = can(ctx.actor, 'sales.prices.manage');
  return ok({
    customer: customer.data, today, lines: linesOf(rows, names, today),
    lastChange: last ? { at: last.at.toISOString(), byName: last.byName } : null,
    canEdit, products: canEdit ? await productsWithPurchasePrice(ctx.now) : null,
  });
}

