// Статьи расходов и доходов, арендаторы, шаблоны расходов, план выручки, отключение записей (M-6, M-7, M-5).
// Статьи, арендаторы и шаблоны ведёт гл. бухгалтер (`money.articles.manage`), план выручки — учредитель (`money.refs.manage`).
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import {
  bankAccounts, cardTerminals, cashRegisters, deliveryAggregators, expenseArticles, expenseTemplates, incomeArticles, legalEntities,
  locations, revenuePlans,
} from '@/db/schema';
import { recordChange } from '@/domain/catalog/internal';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import {
  fieldError, idempotencyKeySchema, KOPECKS, LOCAL_DATE, MONTH, optText, OPTIONAL_UUID, saveRef, text, uuid,
} from './common';
import { INCOME_RECURRENCES, type RefKind } from './types';

export type ExpenseArticleRow = typeof expenseArticles.$inferSelect;
export type IncomeArticleRow = typeof incomeArticles.$inferSelect;
export type ExpenseTemplateRow = typeof expenseTemplates.$inferSelect;
export type RevenuePlanRow = typeof revenuePlans.$inferSelect;

const forbidden = () => err('FORBIDDEN');
const canArticles = (ctx: Ctx) => can(ctx.actor, 'money.articles.manage');
const missing = (field: string) => fieldError(field, 'money.refs.err.refMissing');
const SYSTEM_LOCKED = () => err('CONFLICT', 'money.refs.err.systemArticle');

export const expenseArticleSchema = z.object({
  idempotencyKey: idempotencyKeySchema, id: uuid.optional(), name: text(120), parentId: OPTIONAL_UUID,
  isGeneral: z.boolean().default(false), receiptPhotoMin: KOPECKS.nullish().transform((v) => v ?? null),
});

/** Статья расходов: подкатегория (родитель — статья верхнего уровня), «общий — делится по выручке», порог фото чека. */
export async function upsertExpenseArticle(ctx: Ctx, input: z.input<typeof expenseArticleSchema>): Promise<Result<{ id: Id }>> {
  if (!canArticles(ctx)) return forbidden();
  const parsed = expenseArticleSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  const check = async (tx: Tx, selfId: Id | null): Promise<Result<void> | void> => {
    if (selfId && selfId === v.parentId) return fieldError('parentId', 'money.refs.err.parentSelf');
    if (v.parentId) {
      const [p] = await tx.select({ parent: expenseArticles.parentId, a: expenseArticles.isActive }).from(expenseArticles).where(eq(expenseArticles.id, v.parentId));
      if (!p || !p.a) return missing('parentId');
      if (p.parent) return fieldError('parentId', 'money.refs.err.parentDepth');
    }
    const same = await tx.select({ id: expenseArticles.id }).from(expenseArticles).where(and(
      sql`lower(${expenseArticles.name}) = lower(${v.name})`,
      v.parentId ? eq(expenseArticles.parentId, v.parentId) : sql`${expenseArticles.parentId} is null`,
      selfId ? sql`${expenseArticles.id} <> ${selfId}` : undefined,
    ));
    if (same.length > 0) return fieldError('name', 'money.refs.err.nameTaken');
  };
  return saveRef({
    entity: 'expense_article', idempotencyKey, id,
    exists: async (tx, key) => (await tx.select({ id: expenseArticles.id }).from(expenseArticles).where(eq(expenseArticles.id, key))).length > 0,
    insert: async (tx, key) => (await check(tx, null)) ?? void (await tx.insert(expenseArticles).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId })),
    update: async (tx, key) => {
      const [row] = await tx.select({ code: expenseArticles.systemCode }).from(expenseArticles).where(eq(expenseArticles.id, key));
      if (row?.code) return SYSTEM_LOCKED();
      return (await check(tx, key)) ?? void (await tx.update(expenseArticles).set(v).where(eq(expenseArticles.id, key)));
    },
  }, ctx.actor.userId);
}

export const incomeArticleSchema = z.object({
  idempotencyKey: idempotencyKeySchema, id: uuid.optional(), name: text(120), locationId: OPTIONAL_UUID, legalEntityId: OPTIONAL_UUID,
  recurrence: z.enum(INCOME_RECURRENCES).default('none'), expectedAmount: KOPECKS.nullish().transform((v) => v ?? null),
  dayOfMonth: z.number().int().min(1, 'errors.field.invalid').max(31, 'errors.field.invalid').nullish().transform((v) => v ?? null),
  isRent: z.boolean().default(false), tenant: optText(120), premises: optText(120),
  contractFrom: LOCAL_DATE.nullish().transform((v) => v ?? null), contractTo: LOCAL_DATE.nullish().transform((v) => v ?? null),
}).superRefine((v, c) => {
  if (v.isRent && !v.tenant) c.addIssue({ code: 'custom', path: ['tenant'], message: 'errors.field.required' });
  if (v.contractFrom && v.contractTo && v.contractTo < v.contractFrom) c.addIssue({ code: 'custom', path: ['contractTo'], message: 'money.refs.err.contractDates' });
});

/** Статья прочих доходов; аренда — со своим арендатором, помещением и сроком договора. */
export async function upsertIncomeArticle(ctx: Ctx, input: z.input<typeof incomeArticleSchema>): Promise<Result<{ id: Id }>> {
  if (!canArticles(ctx)) return forbidden();
  const parsed = incomeArticleSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  const check = async (tx: Tx): Promise<Result<void> | void> => {
    if (v.locationId && (await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, v.locationId))).length === 0) return missing('locationId');
    if (v.legalEntityId && (await tx.select({ id: legalEntities.id }).from(legalEntities).where(eq(legalEntities.id, v.legalEntityId))).length === 0) return missing('legalEntityId');
  };
  return saveRef({
    entity: 'income_article', idempotencyKey, id,
    exists: async (tx, key) => (await tx.select({ id: incomeArticles.id }).from(incomeArticles).where(eq(incomeArticles.id, key))).length > 0,
    insert: async (tx, key) => (await check(tx)) ?? void (await tx.insert(incomeArticles).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId })),
    update: async (tx, key) => {
      const [row] = await tx.select({ code: incomeArticles.systemCode }).from(incomeArticles).where(eq(incomeArticles.id, key));
      if (row?.code) return SYSTEM_LOCKED();
      return (await check(tx)) ?? void (await tx.update(incomeArticles).set(v).where(eq(incomeArticles.id, key)));
    },
  }, ctx.actor.userId);
}

const templateSchema = z.object({ idempotencyKey: idempotencyKeySchema, id: uuid.optional(), locationId: uuid, articleId: uuid, label: text(80) });

/** Шаблон частого расхода точки: управляющий выбирает, а не печатает. */
export async function upsertExpenseTemplate(ctx: Ctx, input: z.input<typeof templateSchema>): Promise<Result<{ id: Id }>> {
  if (!canArticles(ctx)) return forbidden();
  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  const check = async (tx: Tx): Promise<Result<void> | void> => {
    if ((await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, v.locationId))).length === 0) return missing('locationId');
    const [a] = await tx.select({ a: expenseArticles.isActive }).from(expenseArticles).where(eq(expenseArticles.id, v.articleId));
    if (!a?.a) return missing('articleId');
  };
  return saveRef({
    entity: 'expense_template', idempotencyKey, id,
    exists: async (tx, key) => (await tx.select({ id: expenseTemplates.id }).from(expenseTemplates).where(eq(expenseTemplates.id, key))).length > 0,
    insert: async (tx, key) => (await check(tx)) ?? void (await tx.insert(expenseTemplates).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId })),
    update: async (tx, key) => (await check(tx)) ?? void (await tx.update(expenseTemplates).set(v).where(eq(expenseTemplates.id, key))),
  }, ctx.actor.userId);
}

const planSchema = z.object({ idempotencyKey: idempotencyKeySchema, locationId: uuid, month: MONTH, amount: KOPECKS });

/** План выручки точки на месяц: запись перезаписывает сумму; повтор того же значения ничего не меняет. */
export async function setRevenuePlan(ctx: Ctx, input: z.input<typeof planSchema>): Promise<Result<void>> {
  if (!can(ctx.actor, 'money.refs.manage')) return forbidden();
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const v = parsed.data;
  return withTx(async (tx) => {
    if ((await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, v.locationId))).length === 0) return missing('locationId');
    const [before] = await tx.select({ amount: revenuePlans.amount }).from(revenuePlans)
      .where(and(eq(revenuePlans.locationId, v.locationId), eq(revenuePlans.month, v.month)));
    if (before?.amount === v.amount) return ok(undefined);
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'revenue_plan', entityId: `${v.locationId}:${v.month}`, action: before ? 'update' : 'create',
      before: before ? { amount: before.amount } : null, after: { amount: v.amount } });
    await tx.insert(revenuePlans).values({ locationId: v.locationId, month: v.month, amount: v.amount, updatedAt: ctx.now, updatedBy: ctx.actor.userId })
      .onConflictDoUpdate({ target: [revenuePlans.locationId, revenuePlans.month], set: { amount: v.amount, updatedAt: ctx.now, updatedBy: ctx.actor.userId } });
    return ok(undefined);
  });
}

/** Планы месяца; управляющий видит только свою точку (`money.articles.view` с областью точки). */
export async function listRevenuePlans(ctx: Ctx, input: { month: string }): Promise<Result<RevenuePlanRow[]>> {
  const parsed = z.object({ month: MONTH }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'money.refs.manage') && !can(ctx.actor, 'money.articles.manage')) return forbidden();
  return ok(await getDb().select().from(revenuePlans).where(eq(revenuePlans.month, parsed.data.month)).orderBy(asc(revenuePlans.locationId)));
}

/** Статьи расходов: гл. бухгалтер и учредитель — все; активные — для выбора в формах. */
export async function listExpenseArticles(ctx: Ctx, input?: { activeOnly?: boolean }): Promise<Result<ExpenseArticleRow[]>> {
  if (!can(ctx.actor, 'money.articles.view', { locationId: ctx.actor.locationId ?? undefined })) return forbidden();
  const rows = await getDb().select().from(expenseArticles).orderBy(asc(expenseArticles.name));
  return ok(rows.filter((r) => !input?.activeOnly || r.isActive));
}

export async function listIncomeArticles(ctx: Ctx, input?: { activeOnly?: boolean }): Promise<Result<IncomeArticleRow[]>> {
  if (!can(ctx.actor, 'money.articles.manage')) return forbidden();
  const rows = await getDb().select().from(incomeArticles).orderBy(asc(incomeArticles.name));
  return ok(rows.filter((r) => !input?.activeOnly || r.isActive));
}

/** Шаблоны расходов: управляющий — своей точки (`locationId` обязателен и проверяется `can`), гл. бухгалтер — любой. */
export async function listExpenseTemplates(ctx: Ctx, input: { locationId?: Id; activeOnly?: boolean }): Promise<Result<ExpenseTemplateRow[]>> {
  if (!can(ctx.actor, 'money.articles.view', { locationId: input.locationId })) return forbidden();
  const rows = await getDb().select().from(expenseTemplates).orderBy(asc(expenseTemplates.label));
  return ok(rows.filter((r) => (!input.locationId || r.locationId === input.locationId) && (!input.activeOnly || r.isActive)));
}

const REF_TABLES = {
  legal_entity: { table: legalEntities, manage: 'refs' }, bank_account: { table: bankAccounts, manage: 'refs' },
  cash_register: { table: cashRegisters, manage: 'refs' }, terminal: { table: cardTerminals, manage: 'refs' },
  aggregator: { table: deliveryAggregators, manage: 'refs' }, expense_article: { table: expenseArticles, manage: 'articles' },
  income_article: { table: incomeArticles, manage: 'articles' }, expense_template: { table: expenseTemplates, manage: 'articles' },
} as const;

const activeSchema = z.object({ kind: z.enum(['legal_entity', 'bank_account', 'cash_register', 'terminal', 'aggregator', 'expense_article', 'income_article', 'expense_template']), id: uuid, active: z.boolean() });

/** Архив: «Не работает» убирает запись из выбора, история остаётся; удаления нет. Системные статьи не отключаются. */
export async function setMoneyRefActive(ctx: Ctx, input: { kind: RefKind; id: Id; active: boolean }): Promise<Result<void>> {
  const parsed = activeSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { kind, id, active } = parsed.data;
  const spec = REF_TABLES[kind];
  if (!can(ctx.actor, spec.manage === 'refs' ? 'money.refs.manage' : 'money.articles.manage')) return forbidden();
  return withTx(async (tx) => {
    const table = spec.table;
    const [row] = await tx.select().from(table).where(eq(table.id, id));
    if (!row) return err('NOT_FOUND');
    if ('systemCode' in row && row.systemCode) return SYSTEM_LOCKED();
    await tx.update(table).set({ isActive: active }).where(eq(table.id, id));
    return ok(undefined);
  });
}
