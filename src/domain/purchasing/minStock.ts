// Минимальный остаток (§10, история 76): после записи, уменьшившей остаток склада или цеха, — одна открытая задача на товар и точку.
import { and, eq, inArray } from 'drizzle-orm';
import { locations, minStock, products, purchaseTasks } from '@/db/schema';
import { MIN_STOCK_LOCATION_TYPES } from '@/domain/catalog/types';
import { getBalance } from '@/domain/ledger';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, SysCtx } from '@/domain/platform/types';
import { createTasks } from './tasks';

const EPS = 0.0005;

/** Округление вверх до упаковки (первая упаковка товара); без упаковок — до 3 знаков, у штук — до целого. */
function roundUpToPack(need: number, packFactor: number | null, pieces: boolean): number {
  if (packFactor && packFactor > 0) return Math.ceil(need / packFactor - EPS) * packFactor;
  return pieces ? Math.ceil(need - EPS) : Math.ceil(need * 1000 - EPS) / 1000;
}

/** Внутренняя, в транзакции вызывающего (после записи движений — точка уже под блокировкой остатка, дублей нет). */
export async function ensureMinStockTask(tx: Tx, sys: Ctx | SysCtx, args: { productId: Id; locationId: Id }): Promise<void> {
  const [loc] = await tx.select({ type: locations.type }).from(locations).where(eq(locations.id, args.locationId));
  if (!loc || !MIN_STOCK_LOCATION_TYPES.includes(loc.type)) return;
  const [min] = await tx.select({ qty: minStock.minQty }).from(minStock)
    .where(and(eq(minStock.productId, args.productId), eq(minStock.locationId, args.locationId)));
  if (!min) return;
  const { qty } = await getBalance(tx, args);
  if (qty >= Number(min.qty) - EPS) return;
  const [open] = await tx.select({ id: purchaseTasks.id }).from(purchaseTasks).where(and(eq(purchaseTasks.productId, args.productId),
    eq(purchaseTasks.toLocationId, args.locationId), inArray(purchaseTasks.status, ['open', 'in_progress']))).limit(1);
  if (open) return;
  const [p] = await tx.select({ packUnits: products.packUnits, baseUnit: products.baseUnit }).from(products).where(eq(products.id, args.productId));
  const need = roundUpToPack(Number(min.qty) - qty, p?.packUnits[0]?.factor ?? null, p?.baseUnit === 'pcs');
  await createTasks(tx, sys, [{ productId: args.productId, qty: need, toLocationId: args.locationId, origin: 'min_stock' }]);
}
