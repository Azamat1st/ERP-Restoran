// Мир разделки и выпуска (часть A1, «Швы для тестов»): части «Туши барана» с нормами; производственный цех с приёмщиком.
// В общий мир не входит — поплывут счётчики чужих тестов (меню, задачи, плитки).
import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { locations, sessions, users, workers } from '@/db/schema';
import { createProduct, updateProduct } from '@/domain/catalog';
import { clock } from '@/domain/platform/clock';
import type { Actor, Ctx, Id } from '@/domain/platform/types';
import type { World } from './world';

/** Нормы выхода частей, % от веса туши: баранина 70, кости 10 → норма отхода 20 %. */
export const MEAT_PART_YIELDS = { meat: 70, bones: 10 } as const;

export type MeatParts = { meat: Id; bones: Id };

/** «Баранина» мира становится частью «Туши барана», заводится вторая часть «Кости бараньи». Через команды справочника (учредитель). */
export async function setMeatParts(w: World): Promise<MeatParts> {
  const meat = await updateProduct(w.ctx.admin, { id: w.products.lambMeat, cutFromProductId: w.products.lambCarcass, yieldPct: MEAT_PART_YIELDS.meat });
  if (!meat.ok) throw new Error(`setMeatParts: ${JSON.stringify(meat.error)}`);
  const bones = await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: 'Кости бараньи', group: null, baseUnit: 'kg', packUnits: [],
    isMeat: true, hasPieces: false, supplyLocationId: w.loc.cex, cutFromProductId: w.products.lambCarcass, yieldPct: MEAT_PART_YIELDS.bones });
  if (!bones.ok) throw new Error(`setMeatParts: ${JSON.stringify(bones.error)}`);
  return { meat: w.products.lambMeat, bones: bones.data.id };
}

export type ProductionCex = { loc: Id; ctx: Ctx; workerId: Id };

/** Производственный цех «[тест] Производственный цех», его приёмщик (логин pcex, пароль мира — как у `cex`) с ctx и сотрудник цеха без учётки. */
export async function addProductionCex(w: World): Promise<ProductionCex> {
  const now = w.ctx.admin.now;
  return getDb().transaction(async (tx) => {
    const [loc] = await tx.insert(locations).values({ name: '[тест] Производственный цех', type: 'cex', cexKind: 'production', isPlaceholderName: true,
      createdAt: now }).returning({ id: locations.id });
    const [cex] = await tx.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, w.ctx.cex.actor.userId));
    const [user] = await tx.insert(users).values({ fullName: 'Приёмщик производственного цеха', login: 'pcex', passwordHash: cex.passwordHash, role: 'cex_receiver',
      locationId: loc.id, locale: 'ru', createdAt: now }).returning({ id: users.id });
    const [session] = await tx.insert(sessions).values({ tokenHash: createHash('sha256').update(randomUUID()).digest('hex'), userId: user.id,
      deviceId: 'test-device', userAgent: 'vitest', ip: '127.0.0.1', createdAt: now, lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 30 * 24 * 3600 * 1000) }).returning({ id: sessions.id });
    const [worker] = await tx.insert(workers).values({ fullName: 'Сотрудник производственного цеха', locationId: loc.id, pinHash: 'not-a-pin',
      createdAt: now }).returning({ id: workers.id });
    const actor: Actor = { userId: user.id, fullName: 'Приёмщик производственного цеха', role: 'cex_receiver', locationId: loc.id, locale: 'ru',
      sessionId: session.id, deviceId: 'test-device', servedLocationIds: [], legalEntityIds: [] };
    const ctx = Object.defineProperty({ actor, actingLocationId: loc.id }, 'now', { get: () => clock.now(), enumerable: true }) as Ctx;
    return { loc: loc.id, ctx, workerId: worker.id };
  });
}
