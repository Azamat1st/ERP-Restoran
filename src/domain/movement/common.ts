// Общее для команд movement: точка команды, схемы строк, загрузка товаров и точек, перевод в базовую единицу.
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { files, locations, products, workers } from '@/db/schema';
import { qtyError, toBaseQty, QTY_MAX, type Location, type Product } from '@/domain/catalog';
import { toLocation } from '@/domain/catalog/locations';
import { err, ERROR_MESSAGE_KEYS, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { REASON_MIN } from './types';

export const uuid = z.uuid('errors.field.invalid');
export const isoTime = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'errors.field.invalid');
export const reasonSchema = z.string().trim().min(REASON_MIN, 'movement.err.reasonShort').max(500);
export const optionalText = z.string().trim().max(500).nullish().transform((s) => s || null);
export const qtyLineSchema = z.object({ productId: uuid, qty: z.number().finite().nonnegative('errors.field.invalid').max(QTY_MAX, 'errors.field.invalid'),
  unit: z.string().max(60).nullish(), pieces: z.number().int().nonnegative().nullish(), pieceWeights: z.array(z.number().positive()).max(500).nullish() });

export const invalid = (fields: Record<string, string>, meta?: Record<string, unknown>): Result<never> =>
  err('VALIDATION', ERROR_MESSAGE_KEYS.VALIDATION, { fields, ...(meta ? { meta } : {}) });
export const EPS = 0.0005;
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
/** Точка команды: у сотрудника — своя, у админа — выбранная в «Работать за точку» (§4). */
export const actingLocation = (ctx: Ctx): Id | null => ctx.actingLocationId;

export type ProductRow = typeof products.$inferSelect;
export const asProduct = (r: ProductRow): Product => ({ id: r.id, name: r.name, group: r.groupName, baseUnit: r.baseUnit, packUnits: r.packUnits,
  isMeat: r.isMeat, hasPieces: r.hasPieces, supplyLocationId: r.supplyLocationId, isActive: r.isActive, needsReview: r.needsReview });

export async function loadProducts(tx: Tx, ids: Id[]): Promise<Map<Id, ProductRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select().from(products).where(inArray(products.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

export async function loadLocations(tx: Tx, ids: Id[]): Promise<Map<Id, Location>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await tx.select().from(locations).where(inArray(locations.id, unique));
  return new Map(rows.map((r) => [r.id, toLocation(r)]));
}

/** Количество строки в базовой единице; 0 разрешён только там, где allowZero (лист сборки: «собрано 0»). */
export function baseQty(p: ProductRow, line: { qty: number; unit?: string | null }, allowZero = false): { ok: true; qty: number } | { ok: false; key: string } {
  const unit = line.unit ?? null;
  if (unit !== null && unit !== p.baseUnit && !p.packUnits.some((u) => u.name === unit)) return { ok: false, key: 'errors.field.invalid' };
  const qty = toBaseQty(asProduct(p), { qty: line.qty, unit });
  if (qty === 0) return allowZero ? { ok: true, qty } : { ok: false, key: 'errors.field.invalid' };
  const e = qtyError(qty, p.baseUnit);
  return e ? { ok: false, key: e } : { ok: true, qty };
}

/** Активные работники точки — шаг «Кто везёт» (§10). */
export async function activeWorkers(tx: Tx, locationId: Id): Promise<{ id: Id; fullName: string }[]> {
  return tx.select({ id: workers.id, fullName: workers.fullName }).from(workers)
    .where(and(eq(workers.locationId, locationId), eq(workers.isActive, true))).orderBy(workers.fullName);
}

/** Фото — только свои загрузки. */
export async function photosOwned(tx: Tx, ctx: Ctx, fileIds: Id[]): Promise<boolean> {
  if (fileIds.length === 0) return true;
  const rows = await tx.select({ id: files.id, by: files.uploadedBy }).from(files).where(inArray(files.id, fileIds));
  return fileIds.every((id) => rows.some((r) => r.id === id && r.by === ctx.actor.userId));
}
