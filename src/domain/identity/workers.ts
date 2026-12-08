import { and, asc, eq, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { workers } from '@/db/schema';
import { recordChange } from '@/domain/catalog/internal';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { lockAttempts, PIN_FAILS, pinFailures, pinLocks, recordAttempt } from './attempts';
import { checkLocationType } from './guards';
import { idempotentId, uniqueViolation } from './idempotency';
import { can } from './permissions';
import { fullNameSchema, pinSchema } from './rules';
import { hashSecret, verifySecret } from './secrets';
import { WORKER_LOCATION_TYPES, type WorkerRow } from './types';

const forbidden = () => err('FORBIDDEN');
const uuid = z.uuid('errors.field.invalid');
const WORKER_LOCATION_KEY = 'identity.workers.locationType';

export async function createWorker(ctx: Ctx, input: { idempotencyKey: string; fullName: string; locationId: Id; pin: string }): Promise<Result<{ workerId: Id }>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ idempotencyKey: z.string().min(1).max(100), fullName: fullNameSchema, locationId: uuid, pin: pinSchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  const id = idempotentId('worker', ctx.actor.userId, data.idempotencyKey);
  const replay = { ok: true as const, data: { workerId: id }, replayed: true };
  const pinHash = await hashSecret(data.pin);
  try {
    return await withTx(async (tx) => {
      if ((await tx.select({ id: workers.id }).from(workers).where(eq(workers.id, id))).length > 0) return replay;
      const locationError = await checkLocationType(tx, data.locationId, WORKER_LOCATION_TYPES, WORKER_LOCATION_KEY);
      if (locationError) return locationError;
      await tx.insert(workers).values({ id, fullName: data.fullName, locationId: data.locationId, pinHash, createdAt: ctx.now, createdBy: ctx.actor.userId });
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'worker', entityId: id, action: 'create', before: null,
        after: { fullName: data.fullName, locationId: data.locationId } });
      return ok({ workerId: id });
    });
  } catch (error) {
    if (uniqueViolation(error)?.constraint === 'workers_pkey') return replay;
    throw error;
  }
}

export async function updateWorker(ctx: Ctx, input: { workerId: Id; fullName?: string; locationId?: Id }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ workerId: uuid, fullName: fullNameSchema.optional(), locationId: uuid.optional() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  return withTx(async (tx) => {
    const [worker] = await tx.select().from(workers).where(eq(workers.id, data.workerId));
    if (!worker) return err('NOT_FOUND');
    if (data.locationId && data.locationId !== worker.locationId) {
      const locationError = await checkLocationType(tx, data.locationId, WORKER_LOCATION_TYPES, WORKER_LOCATION_KEY);
      if (locationError) return locationError;
    }
    const after = { fullName: data.fullName ?? worker.fullName, locationId: data.locationId ?? worker.locationId };
    await tx.update(workers).set(after).where(eq(workers.id, worker.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'worker', entityId: worker.id, action: 'update',
      before: { fullName: worker.fullName, locationId: worker.locationId }, after });
    return ok(undefined);
  });
}

/** PIN задаёт и сбрасывает только админ (§5). */
export async function resetWorkerPin(ctx: Ctx, input: { workerId: Id; pin: string }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ workerId: uuid, pin: pinSchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const pinHash = await hashSecret(parsed.data.pin);
  return withTx(async (tx) => {
    const updated = await tx.update(workers).set({ pinHash }).where(eq(workers.id, parsed.data.workerId)).returning({ id: workers.id });
    if (updated.length === 0) return err('NOT_FOUND');
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'worker', entityId: parsed.data.workerId, action: 'reset_pin', before: null, after: null });
    return ok(undefined);
  });
}

export async function setWorkerActive(ctx: Ctx, input: { workerId: Id; active: boolean }): Promise<Result<void>> {
  if (!can(ctx.actor, 'users.manage')) return forbidden();
  const parsed = z.object({ workerId: uuid, active: z.boolean() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [worker] = await tx.select().from(workers).where(eq(workers.id, parsed.data.workerId));
    if (!worker) return err('NOT_FOUND');
    await tx.update(workers).set({ isActive: parsed.data.active }).where(eq(workers.id, worker.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'worker', entityId: worker.id,
      action: parsed.data.active ? 'activate' : 'deactivate', before: { isActive: worker.isActive }, after: { isActive: parsed.data.active } });
    return ok(undefined);
  });
}

/** Админу — любые; приёмщику склада и цеха и управляющему — только своей точки. */
export async function listWorkers(ctx: Ctx, input: { locationId?: Id; active?: boolean }): Promise<Result<WorkerRow[]>> {
  const parsed = z.object({ locationId: uuid.optional(), active: z.boolean().optional() }).safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const isAdmin = ctx.actor.role === 'admin';
  const locationId = isAdmin ? parsed.data.locationId : (parsed.data.locationId ?? ctx.actingLocationId);
  if (!isAdmin && !can(ctx.actor, 'issue.create', { locationId }) && !can(ctx.actor, 'cash.shift.work', { locationId })) return forbidden();
  const where: SQL[] = [];
  if (locationId) where.push(eq(workers.locationId, locationId));
  if (parsed.data.active !== undefined) where.push(eq(workers.isActive, parsed.data.active));
  const db = getDb();
  const rows = await db.select().from(workers).where(and(...where)).orderBy(asc(workers.fullName));
  const locks = await pinLocks(db, { workerIds: rows.map((r) => r.id), now: ctx.now });
  return ok(rows.map((row) => ({ id: row.id, fullName: row.fullName, locationId: row.locationId, isActive: row.isActive,
    pinLockedUntil: locks.get(row.id)?.toISOString() ?? null })));
}

/**
 * Внутренняя: PIN работника в транзакции вызывающей команды. Неудача пишется с учёткой приёмщика и устройством,
 * поэтому команда при ошибке PIN должна вернуть Result, а не бросать исключение — иначе запись откатится.
 * Счёт неудач и запись попытки идут под блокировкой сотрудника (`lockAttempts`, до конца транзакции вызывающего): одновременные
 * запросы видят неудачи друг друга, и лимит пачкой не обойти.
 */
export async function verifyWorkerPin(tx: Tx, ctx: Ctx, args: { workerId: Id; pin: string; locationId: Id }): Promise<Result<{ workerId: Id; fullName: string }>> {
  const [worker] = await tx.select().from(workers).where(eq(workers.id, args.workerId));
  if (!worker || !worker.isActive || worker.locationId !== args.locationId) return err('FORBIDDEN', 'identity.pin.workerUnavailable');
  await lockAttempts(tx, [`pin:${worker.id}`]);
  const before = await pinFailures(tx, { workerId: worker.id, now: ctx.now });
  if (before.lockedUntil) return err('RATE_LIMITED', 'identity.pin.locked', { meta: { retryAt: before.lockedUntil.toISOString() } });
  const valid = await verifySecret(worker.pinHash, String(args.pin ?? ''));
  await recordAttempt(tx, { kind: 'pin', subject: worker.id, ip: null, actorUserId: ctx.actor.userId, deviceId: ctx.actor.deviceId, success: valid, at: ctx.now });
  if (valid) return ok({ workerId: worker.id, fullName: worker.fullName });
  const after = await pinFailures(tx, { workerId: worker.id, now: ctx.now });
  if (after.lockedUntil) return err('RATE_LIMITED', 'identity.pin.locked', { meta: { retryAt: after.lockedUntil.toISOString() } });
  return err('PIN_INVALID', 'identity.pin.invalid', { meta: { attemptsLeft: PIN_FAILS - after.failures } });
}
