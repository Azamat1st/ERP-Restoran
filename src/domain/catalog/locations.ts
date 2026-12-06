import { and, asc, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { documents, locations, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { hasMovements } from '@/domain/ledger/documents';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import { CEX_KINDS, LOCATION_TYPES, type CexKind, type Ctx, type Id, type LocationType, type Result } from '@/domain/platform/types';
import { fieldError, forbidden, idempotencyKeySchema, nameSchema, uuid } from './common';
import { cexKindFor, recordChange } from './internal';
import { normName } from './normalize';
import { SOURCE_LOCATION_TYPES, STOCK_LOCATION_TYPES, type Location } from './types';

const LOCATION_NAME_MAX = 60;
const nameTaken = () => fieldError('name', 'catalog.location.nameTaken');

export const toLocation = (row: typeof locations.$inferSelect): Location => ({
  id: row.id, name: row.name, type: row.type, isActive: row.isActive, isPlaceholderName: row.isPlaceholderName,
  tracksStock: STOCK_LOCATION_TYPES.includes(row.type), canBeSource: SOURCE_LOCATION_TYPES.includes(row.type),
  shiftMode: row.shiftMode as Location['shiftMode'], hasCashRegister: row.hasCashRegister, managerUserId: row.managerUserId,
  cexKind: row.cexKind ?? null,
});

const cexKindOnlyCex = () => fieldError('cexKind', 'catalog.location.cexKindOnlyCex');

async function nameIsTaken(tx: Tx, name: string, exceptId?: Id): Promise<boolean> {
  const where = [sql`lower(${locations.name}) = ${normName(name)}`];
  if (exceptId) where.push(ne(locations.id, exceptId));
  return (await tx.select({ id: locations.id }).from(locations).where(and(...where))).length > 0;
}

/** Все роли: «Куда», заявки, отчёты (история 5). activeOnly — для новых операций. */
export async function listLocations(ctx: Ctx, input: { activeOnly?: boolean; types?: LocationType[] }): Promise<Result<Location[]>> {
  const parsed = z.object({ activeOnly: z.boolean().optional(), types: z.array(z.enum(LOCATION_TYPES)).optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const where: SQL[] = [];
  if (parsed.data.activeOnly) where.push(eq(locations.isActive, true));
  if (parsed.data.types?.length) where.push(inArray(locations.type, parsed.data.types));
  const rows = await getDb().select().from(locations).where(and(...where)).orderBy(asc(locations.name));
  return ok(rows.map(toLocation));
}

export async function createLocation(ctx: Ctx, input: { idempotencyKey: string; name: string; type: LocationType; cexKind?: CexKind | null }): Promise<Result<{ id: Id }>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ idempotencyKey: idempotencyKeySchema, name: nameSchema(LOCATION_NAME_MAX), type: z.enum(LOCATION_TYPES),
    cexKind: z.enum(CEX_KINDS).nullish() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (parsed.data.cexKind && parsed.data.type !== 'cex') return cexKindOnlyCex();
  const data = { ...parsed.data, cexKind: cexKindFor(parsed.data.type, parsed.data.cexKind) };
  const id = idempotentId('location', ctx.actor.userId, data.idempotencyKey);
  const replay = { ok: true as const, data: { id }, replayed: true };
  try {
    return await withTx(async (tx) => {
      if ((await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, id))).length > 0) return replay;
      if (await nameIsTaken(tx, data.name)) return nameTaken();
      await tx.insert(locations).values({ id, name: data.name, type: data.type, cexKind: data.cexKind, isPlaceholderName: false, createdAt: ctx.now });
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'location', entityId: id, action: 'create', before: null,
        after: { name: data.name, type: data.type, cexKind: data.cexKind } });
      return ok({ id });
    });
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique?.constraint === 'locations_pkey') return replay;
    if (unique) return nameTaken();
    throw error;
  }
}

/**
 * Переименование снимает «название-заготовка». Тип не меняется после первого движения на точке (история 3) — CONFLICT.
 * Вид цеха меняется в любой момент; уход из `cex` обнуляет вид, переход в `cex` без вида пишет «мясной».
 */
export async function updateLocation(ctx: Ctx, input: { id: Id; name?: string; type?: LocationType; cexKind?: CexKind | null }): Promise<Result<void>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ id: uuid, name: nameSchema(LOCATION_NAME_MAX).optional(), type: z.enum(LOCATION_TYPES).optional(),
    cexKind: z.enum(CEX_KINDS).nullish() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  try {
    return await withTx(async (tx) => {
      const [row] = await tx.select().from(locations).where(eq(locations.id, data.id));
      if (!row) return err('NOT_FOUND');
      if (data.name && (await nameIsTaken(tx, data.name, row.id))) return nameTaken();
      if (data.type && data.type !== row.type && (await hasMovements(tx, { locationId: row.id }))) return err('CONFLICT', 'movement.err.locationTypeLocked');
      const type = data.type ?? row.type;
      if (data.cexKind && type !== 'cex') return cexKindOnlyCex();
      const renamed = data.name !== undefined && data.name !== row.name;
      const after = { name: data.name ?? row.name, type, cexKind: cexKindFor(type, data.cexKind ?? row.cexKind),
        isPlaceholderName: renamed ? false : row.isPlaceholderName };
      await tx.update(locations).set(after).where(eq(locations.id, row.id));
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'location', entityId: row.id, action: 'update',
        before: { name: row.name, type: row.type, cexKind: row.cexKind, isPlaceholderName: row.isPlaceholderName }, after });
      return ok(undefined);
    });
  } catch (error) {
    if (uniqueViolation(error)) return nameTaken();
    throw error;
  }
}

/** Документы «в пути» или «заказано» в точку или из неё (история 6). */
async function documentsInTransit(tx: Tx, locationId: Id): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(documents).where(and(inArray(documents.status, ['in_transit', 'ordered']),
    or(eq(documents.locationId, locationId), eq(documents.fromLocationId, locationId), eq(documents.toLocationId, locationId))));
  return row?.n ?? 0;
}

/** Отключённой нет в новых операциях, история остаётся; пока есть документы «в пути» или «заказано» — CONFLICT {inTransit}. */
export async function setLocationActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ id: uuid, active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [row] = await tx.select().from(locations).where(eq(locations.id, parsed.data.id));
    if (!row) return err('NOT_FOUND');
    if (!parsed.data.active) {
      const inTransit = await documentsInTransit(tx, row.id);
      if (inTransit > 0) return err('CONFLICT', 'catalog.location.inTransit', { meta: { inTransit } });
    }
    await tx.update(locations).set({ isActive: parsed.data.active }).where(eq(locations.id, row.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'location', entityId: row.id,
      action: parsed.data.active ? 'activate' : 'deactivate', before: { isActive: row.isActive }, after: { isActive: parsed.data.active } });
    return ok(undefined);
  });
}

const moneyFieldsSchema = z.object({
  id: uuid, shiftMode: z.enum(['single', 'day_night']), hasCashRegister: z.boolean(), managerUserId: z.uuid('errors.field.invalid').nullish().transform((v) => v ?? null),
});

/** Денежные поля точки (M-7, учредитель): режим смен, «есть ККТ», управляющий — активный управляющий именно этой точки. */
export async function setLocationMoneyFields(ctx: Ctx, input: z.input<typeof moneyFieldsSchema>): Promise<Result<void>> {
  if (!can(ctx.actor, 'money.refs.manage')) return forbidden();
  const parsed = moneyFieldsSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const v = parsed.data;
  return withTx(async (tx) => {
    const [row] = await tx.select().from(locations).where(eq(locations.id, v.id));
    if (!row) return err('NOT_FOUND');
    if (v.managerUserId) {
      const [u] = await tx.select({ role: users.role, a: users.isActive, loc: users.locationId }).from(users).where(eq(users.id, v.managerUserId));
      if (!u || !u.a || u.role !== 'point_manager' || u.loc !== row.id) return fieldError('managerUserId', 'money.refs.err.notPointManager');
    }
    await tx.update(locations).set({ shiftMode: v.shiftMode, hasCashRegister: v.hasCashRegister, managerUserId: v.managerUserId }).where(eq(locations.id, row.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'location', entityId: row.id, action: 'update',
      before: { shiftMode: row.shiftMode, hasCashRegister: row.hasCashRegister, managerUserId: row.managerUserId },
      after: { shiftMode: v.shiftMode, hasCashRegister: v.hasCashRegister, managerUserId: v.managerUserId } });
    return ok(undefined);
  });
}
