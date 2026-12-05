// ИП, счета, ККТ, терминалы, агрегаторы, комиссии, ИП точки (M-5). Пишет только admin (`money.refs.manage`); смотрит гл. бухгалтер,
// бухгалтер по ИП — свои ИП (`money.refs.view` с областью `le`).
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import {
  bankAccounts, cardTerminals, cashRegisters, commissionRates, deliveryAggregators, legalEntities, locationLegalEntities, locations, users,
} from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Result } from '@/domain/platform/types';
import { businessDateOf } from '../docs';
import { moneyScope } from '../scope';
import {
  fieldError, idempotencyKeySchema, LOCAL_DATE, optText, OPTIONAL_UUID, saveRef, text, uuid,
} from './common';

export type LegalEntityRow = typeof legalEntities.$inferSelect;
export type BankAccountRow = typeof bankAccounts.$inferSelect;
export type CashRegisterRow = typeof cashRegisters.$inferSelect;
export type TerminalRow = typeof cardTerminals.$inferSelect & { pct: number | null };
export type AggregatorRow = typeof deliveryAggregators.$inferSelect & { pct: number | null };

const forbidden = () => err('FORBIDDEN');
const canManage = (ctx: Ctx) => can(ctx.actor, 'money.refs.manage');
const missing = (field: string) => fieldError(field, 'money.refs.err.refMissing');

async function legalEntityIsActive(tx: Tx, id: Id): Promise<boolean> {
  const [row] = await tx.select({ a: legalEntities.isActive }).from(legalEntities).where(eq(legalEntities.id, id));
  return row?.a === true;
}
async function locationExists(tx: Tx, id: Id): Promise<boolean> {
  return (await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, id))).length > 0;
}

export const legalEntitySchema = z.object({
  idempotencyKey: idempotencyKeySchema, id: uuid.optional(), name: text(120), inn: optText(12), taxRegime: optText(40), accountantUserId: OPTIONAL_UUID,
});

/** ИП: название, ИНН, режим налогов, бухгалтер по ИП (область `legalEntityIds`). */
export async function upsertLegalEntity(ctx: Ctx, input: z.input<typeof legalEntitySchema>): Promise<Result<{ id: Id }>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = legalEntitySchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  const checkAccountant = async (tx: Tx): Promise<Result<void> | void> => {
    if (!v.accountantUserId) return;
    const [u] = await tx.select({ role: users.role, a: users.isActive }).from(users).where(eq(users.id, v.accountantUserId));
    if (!u || !u.a || u.role !== 'ip_accountant') return fieldError('accountantUserId', 'money.refs.err.notIpAccountant');
  };
  return saveRef({
    entity: 'legal_entity', idempotencyKey, id,
    exists: async (tx, key) => (await tx.select({ id: legalEntities.id }).from(legalEntities).where(eq(legalEntities.id, key))).length > 0,
    insert: async (tx, key) => {
      const bad = await checkAccountant(tx);
      if (bad) return bad;
      await tx.insert(legalEntities).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId });
    },
    update: async (tx, key) => {
      const bad = await checkAccountant(tx);
      if (bad) return bad;
      await tx.update(legalEntities).set(v).where(eq(legalEntities.id, key));
    },
  }, ctx.actor.userId);
}

export const bankAccountSchema = z.object({
  idempotencyKey: idempotencyKeySchema, id: uuid.optional(), legalEntityId: uuid, bank: text(80),
  accountNumber: z.string().trim().regex(/^[0-9A-Za-z]{8,34}$/, 'money.refs.err.accountNumber'),
});

/** Расчётный счёт ИП; номер уникален (по нему выписка находит счёт). */
export async function upsertBankAccount(ctx: Ctx, input: z.input<typeof bankAccountSchema>): Promise<Result<{ id: Id }>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = bankAccountSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  return saveRef({
    entity: 'bank_account', idempotencyKey, id, uniqueFields: { bank_accounts_account_number_unique: 'accountNumber' },
    exists: async (tx, key) => (await tx.select({ id: bankAccounts.id }).from(bankAccounts).where(eq(bankAccounts.id, key))).length > 0,
    insert: async (tx, key) => {
      if (!(await legalEntityIsActive(tx, v.legalEntityId))) return missing('legalEntityId');
      await tx.insert(bankAccounts).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId });
    },
    update: async (tx, key) => {
      if (!(await legalEntityIsActive(tx, v.legalEntityId))) return missing('legalEntityId');
      await tx.update(bankAccounts).set(v).where(eq(bankAccounts.id, key));
    },
  }, ctx.actor.userId);
}

const cashRegisterSchema = z.object({
  idempotencyKey: idempotencyKeySchema, id: uuid.optional(), locationId: uuid, legalEntityId: uuid, name: text(80), hasCumulativeTotal: z.boolean().default(true),
});

/** ККТ точки: у Маркета без ККТ полей Z-отчёта нет (флаг `has_cash_register` точки). */
export async function upsertCashRegister(ctx: Ctx, input: z.input<typeof cashRegisterSchema>): Promise<Result<{ id: Id }>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = cashRegisterSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  const check = async (tx: Tx): Promise<Result<void> | void> => {
    if (!(await locationExists(tx, v.locationId))) return missing('locationId');
    if (!(await legalEntityIsActive(tx, v.legalEntityId))) return missing('legalEntityId');
  };
  return saveRef({
    entity: 'cash_register', idempotencyKey, id,
    exists: async (tx, key) => (await tx.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.id, key))).length > 0,
    insert: async (tx, key) => (await check(tx)) ?? void (await tx.insert(cashRegisters).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId })),
    update: async (tx, key) => (await check(tx)) ?? void (await tx.update(cashRegisters).set(v).where(eq(cashRegisters.id, key))),
  }, ctx.actor.userId);
}

export const terminalSchema = z.object({
  idempotencyKey: idempotencyKeySchema, id: uuid.optional(), locationId: uuid, legalEntityId: uuid, bankAccountId: OPTIONAL_UUID, reconCode: optText(40),
});

/** Эквайринговый терминал точки; счёт зачисления должен принадлежать тому же ИП. */
export async function upsertTerminal(ctx: Ctx, input: z.input<typeof terminalSchema>): Promise<Result<{ id: Id }>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = terminalSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  const check = async (tx: Tx): Promise<Result<void> | void> => {
    if (!(await locationExists(tx, v.locationId))) return missing('locationId');
    if (!(await legalEntityIsActive(tx, v.legalEntityId))) return missing('legalEntityId');
    if (v.bankAccountId) {
      const [acc] = await tx.select({ le: bankAccounts.legalEntityId }).from(bankAccounts).where(eq(bankAccounts.id, v.bankAccountId));
      if (!acc || acc.le !== v.legalEntityId) return fieldError('bankAccountId', 'money.refs.err.accountOtherEntity');
    }
  };
  return saveRef({
    entity: 'terminal', idempotencyKey, id, uniqueFields: { card_terminals_site_code_unique: 'reconCode' },
    exists: async (tx, key) => (await tx.select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.id, key))).length > 0,
    insert: async (tx, key) => (await check(tx)) ?? void (await tx.insert(cardTerminals).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId })),
    update: async (tx, key) => (await check(tx)) ?? void (await tx.update(cardTerminals).set(v).where(eq(cardTerminals.id, key))),
  }, ctx.actor.userId);
}

const aggregatorSchema = z.object({ idempotencyKey: idempotencyKeySchema, id: uuid.optional(), name: text(80), payeeMatch: optText(120) });

/** Агрегатор доставки; `payeeMatch` — как он назван в назначении платежа выписки. */
export async function upsertAggregator(ctx: Ctx, input: z.input<typeof aggregatorSchema>): Promise<Result<{ id: Id }>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = aggregatorSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, id, ...v } = parsed.data;
  return saveRef({
    entity: 'aggregator', idempotencyKey, id, uniqueFields: { delivery_aggregators_name_unique: 'name' },
    exists: async (tx, key) => (await tx.select({ id: deliveryAggregators.id }).from(deliveryAggregators).where(eq(deliveryAggregators.id, key))).length > 0,
    insert: async (tx, key) => void (await tx.insert(deliveryAggregators).values({ id: key, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId })),
    update: async (tx, key) => void (await tx.update(deliveryAggregators).set(v).where(eq(deliveryAggregators.id, key))),
  }, ctx.actor.userId);
}

const rateSchema = z.object({
  idempotencyKey: idempotencyKeySchema, terminalId: OPTIONAL_UUID, aggregatorId: OPTIONAL_UUID,
  pct: z.number('errors.field.invalid').min(0, 'errors.field.invalid').max(100, 'errors.field.invalid')
    .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-9, 'errors.field.invalid'),
  effectiveFrom: LOCAL_DATE,
}).refine((v) => (v.terminalId === null) !== (v.aggregatorId === null), { message: 'money.refs.err.rateTarget', path: ['terminalId'] });

/** Ставка комиссии с даты начала; журнал только на вставку: прошлые смены считаются по ставке на свою дату. */
export async function setCommissionRate(ctx: Ctx, input: z.input<typeof rateSchema>): Promise<Result<{ id: Id }>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { idempotencyKey, ...v } = parsed.data;
  const id = idempotentId('commission_rate', ctx.actor.userId, idempotencyKey);
  try {
    return await withTx(async (tx) => {
      if ((await tx.select({ id: commissionRates.id }).from(commissionRates).where(eq(commissionRates.id, id))).length > 0) {
        return { ok: true as const, data: { id }, replayed: true };
      }
      const target = v.terminalId
        ? await tx.select({ a: cardTerminals.isActive }).from(cardTerminals).where(eq(cardTerminals.id, v.terminalId))
        : await tx.select({ a: deliveryAggregators.isActive }).from(deliveryAggregators).where(eq(deliveryAggregators.id, v.aggregatorId as Id));
      if (!target[0]) return err('NOT_FOUND');
      // Ставка задним числом переписала бы комиссию за закрытые дни: ставка действует с сегодняшнего дня (пояс бизнеса) и позже.
      if (v.effectiveFrom < (await businessDateOf(tx, ctx.now))) return fieldError('effectiveFrom', 'money.refs.err.rateDatePast');
      await tx.insert(commissionRates).values({ id, ...v, createdAt: ctx.now, createdBy: ctx.actor.userId });
      return ok({ id });
    });
  } catch (error) {
    const unique = uniqueViolation(error);
    if (!unique) throw error;
    if (unique.constraint === 'commission_rates_pkey') return { ok: true as const, data: { id }, replayed: true };
    return fieldError('effectiveFrom', 'money.refs.err.rateDateTaken');
  }
}

/** Ставка на дату: последняя с датой начала не позже `date`; `null` — ставки ещё нет. Для сменных расчётов (таски 08, 15). */
export async function commissionPctAt(
  db: Tx | ReturnType<typeof getDb>, target: { terminalId: Id } | { aggregatorId: Id }, date: LocalDate,
): Promise<number | null> {
  const owner = 'terminalId' in target ? eq(commissionRates.terminalId, target.terminalId) : eq(commissionRates.aggregatorId, target.aggregatorId);
  const [row] = await db.select({ pct: commissionRates.pct }).from(commissionRates)
    .where(and(owner, lte(commissionRates.effectiveFrom, date))).orderBy(desc(commissionRates.effectiveFrom)).limit(1);
  return row?.pct ?? null;
}

const locationEntitiesSchema = z.object({ locationId: uuid, legalEntityIds: z.array(uuid).max(10), primaryId: uuid.nullish() });

/** ИП точки: набор целиком, один основной (первый, если не указан). Пустой набор — у точки нет ИП. */
export async function setLocationLegalEntities(ctx: Ctx, input: z.input<typeof locationEntitiesSchema>): Promise<Result<void>> {
  if (!canManage(ctx)) return forbidden();
  const parsed = locationEntitiesSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const ids = [...new Set(parsed.data.legalEntityIds)];
  const primary = parsed.data.primaryId ?? ids[0] ?? null;
  if (primary && !ids.includes(primary)) return fieldError('primaryId', 'money.refs.err.primaryNotInSet');
  return withTx(async (tx) => {
    if (!(await locationExists(tx, parsed.data.locationId))) return err('NOT_FOUND');
    if (ids.length > 0) {
      const found = await tx.select({ id: legalEntities.id }).from(legalEntities).where(and(inArray(legalEntities.id, ids), eq(legalEntities.isActive, true)));
      if (found.length !== ids.length) return missing('legalEntityIds');
    }
    await tx.delete(locationLegalEntities).where(eq(locationLegalEntities.locationId, parsed.data.locationId));
    if (ids.length > 0) {
      await tx.insert(locationLegalEntities).values(ids.map((legalEntityId) => ({
        locationId: parsed.data.locationId, legalEntityId, isPrimary: legalEntityId === primary, createdAt: ctx.now,
      })));
    }
    return ok(undefined);
  });
}

/** ИП точек: `locationId → [{ legalEntityId, isPrimary }]`; бухгалтеру по ИП — только его ИП. */
export async function listLocationLegalEntities(ctx: Ctx): Promise<Result<{ locationId: Id; legalEntityId: Id; isPrimary: boolean }[]>> {
  const scope = readScope(ctx);
  if (!scope) return forbidden();
  const rows = await getDb().select({ locationId: locationLegalEntities.locationId, legalEntityId: locationLegalEntities.legalEntityId, isPrimary: locationLegalEntities.isPrimary })
    .from(locationLegalEntities);
  return ok(rows.filter((r) => 'all' in scope || ('legalEntityIds' in scope && scope.legalEntityIds.includes(r.legalEntityId))));
}

/** Читать справочники ИП может admin, гл. бухгалтер и бухгалтер по ИП (последнему — только строки его ИП). */
function readScope(ctx: Ctx): { all: true } | { legalEntityIds: readonly Id[] } | null {
  const scope = moneyScope(ctx.actor);
  if (!scope) return null;
  if ('all' in scope) return scope;
  if ('legalEntityIds' in scope && ctx.actor.role === 'ip_accountant') return scope;
  return null;
}
const allowedEntity = (scope: { all: true } | { legalEntityIds: readonly Id[] }, id: Id | null): boolean =>
  'all' in scope || (id !== null && scope.legalEntityIds.includes(id));

export async function listLegalEntities(ctx: Ctx, input?: { activeOnly?: boolean }): Promise<Result<LegalEntityRow[]>> {
  const scope = readScope(ctx);
  if (!scope) return forbidden();
  const rows = await getDb().select().from(legalEntities).orderBy(asc(legalEntities.name));
  return ok(rows.filter((r) => allowedEntity(scope, r.id) && (!input?.activeOnly || r.isActive)));
}

export async function listBankAccounts(ctx: Ctx, input?: { activeOnly?: boolean }): Promise<Result<BankAccountRow[]>> {
  const scope = readScope(ctx);
  if (!scope) return forbidden();
  const rows = await getDb().select().from(bankAccounts).orderBy(asc(bankAccounts.bank), asc(bankAccounts.accountNumber));
  return ok(rows.filter((r) => allowedEntity(scope, r.legalEntityId) && (!input?.activeOnly || r.isActive)));
}

export async function listCashRegisters(ctx: Ctx, input?: { activeOnly?: boolean }): Promise<Result<CashRegisterRow[]>> {
  const scope = readScope(ctx);
  if (!scope) return forbidden();
  const rows = await getDb().select().from(cashRegisters).orderBy(asc(cashRegisters.name));
  return ok(rows.filter((r) => allowedEntity(scope, r.legalEntityId) && (!input?.activeOnly || r.isActive)));
}

/** Терминалы с действующей ставкой на `asOf` (по умолчанию сегодня в поясе бизнеса — день передаёт вызывающий). */
export async function listTerminals(ctx: Ctx, input?: { activeOnly?: boolean; asOf?: LocalDate }): Promise<Result<TerminalRow[]>> {
  const scope = readScope(ctx);
  if (!scope) return forbidden();
  const rows = await getDb().select().from(cardTerminals).orderBy(asc(cardTerminals.reconCode));
  const visible = rows.filter((r) => allowedEntity(scope, r.legalEntityId) && (!input?.activeOnly || r.isActive));
  const asOf = input?.asOf ?? await businessDateOf(getDb() as unknown as Tx, ctx.now);
  return ok(await Promise.all(visible.map(async (r) => ({ ...r, pct: await commissionPctAt(getDb(), { terminalId: r.id }, asOf) }))));
}

export async function listAggregators(ctx: Ctx, input?: { activeOnly?: boolean; asOf?: LocalDate }): Promise<Result<AggregatorRow[]>> {
  if (!readScope(ctx)) return forbidden();
  const rows = await getDb().select().from(deliveryAggregators).orderBy(asc(deliveryAggregators.name));
  const visible = rows.filter((r) => !input?.activeOnly || r.isActive);
  const asOf = input?.asOf ?? await businessDateOf(getDb() as unknown as Tx, ctx.now);
  return ok(await Promise.all(visible.map(async (r) => ({ ...r, pct: await commissionPctAt(getDb(), { aggregatorId: r.id }, asOf) }))));
}
