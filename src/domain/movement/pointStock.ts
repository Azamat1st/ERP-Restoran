// Остатки точки для `/l/stock` (§13, D10): пока на точке идёт подсчёт инвентаризации, учёт не раскрывается тем, кто считает вслепую.
import { and, eq } from 'drizzle-orm';
import { documents } from '@/db/schema';
import { getBalances, type BalanceRow } from '@/domain/ledger';
import { ok, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';

/** Строка остатка во время подсчёта: только товар и единица — ни количества, ни минимума, ни метки минуса. */
export type BlindStockRow = Pick<BalanceRow, 'productId' | 'productName' | 'unit'>;
export type PointStock = { blind: true; rows: BlindStockRow[] } | { blind: false; rows: BalanceRow[] };

/** На точке идёт подсчёт — есть инвентаризация в `counting`. */
async function isCountingAt(tx: Tx, locationId: Id): Promise<boolean> {
  const [row] = await tx.select({ id: documents.id }).from(documents)
    .where(and(eq(documents.type, 'inventory'), eq(documents.status, 'counting'), eq(documents.locationId, locationId))).limit(1);
  return Boolean(row);
}

/**
 * Единственное правило D10: учёт точки скрыт от этого пользователя — на точке идёт подсчёт, а он не админ.
 * Им пользуются `/l/stock`, лист сборки, ответ о перерасходе и отчёт «Остатки».
 */
export async function isBookHidden(tx: Tx, ctx: Ctx, locationId: Id): Promise<boolean> {
  return ctx.actor.role !== 'admin' && isCountingAt(tx, locationId);
}

/** Остатки точки; права и поиск — как у `ledger.getBalances`. Во время подсчёта всем, кроме админа, — товары без количеств. */
export async function getPointStock(ctx: Ctx, input: { locationId: Id; search?: string }): Promise<Result<PointStock>> {
  const rows = await getBalances(ctx, input);
  if (!rows.ok) return rows;
  if (!(await withTx((tx) => isBookHidden(tx, ctx, input.locationId)))) return ok({ blind: false, rows: rows.data });
  return ok({ blind: true, rows: rows.data.map(({ productId, productName, unit }) => ({ productId, productName, unit })) });
}
