// Остатки — только сумма движений (§7). Ведутся у складов и цехов (§4).
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { locations, products } from '@/db/schema';
import { listMinStock } from '@/domain/catalog/minStock';
import { STOCK_LOCATION_TYPES } from '@/domain/catalog/types';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { getBalancesTx } from './documents';
import type { BalanceRow } from './types';

const inputSchema = z.object({
  locationId: z.uuid('errors.field.invalid'),
  search: z.string().max(100).optional(),
  onlyNonZero: z.boolean().optional(),
});

/** Админ — любой склад или цех; закупщик — склады и цеха; приёмщик — своя точка. Отрицательный остаток помечен, минимум — из catalog. */
export async function getBalances(ctx: Ctx, input: { locationId: Id; search?: string; onlyNonZero?: boolean }): Promise<Result<BalanceRow[]>> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { locationId, search, onlyNonZero } = parsed.data;
  return withTx(async (tx) => {
    const [loc] = await tx.select({ type: locations.type }).from(locations).where(eq(locations.id, locationId));
    if (!loc) return err('NOT_FOUND');
    if (!can(ctx.actor, 'balances.view', { locationId, locationType: loc.type })) return err('FORBIDDEN');
    if (!STOCK_LOCATION_TYPES.includes(loc.type)) return err('VALIDATION', 'errors.validation', { fields: { locationId: 'ledger.balances.noStock' } });
    const mins = await listMinStock(ctx, { locationId });
    if (!mins.ok) return mins;
    const minBy = new Map(mins.data.map((m) => [m.productId, m.minQty]));
    const balances = await getBalancesTx(tx, { locationId });
    const term = search?.trim().toLowerCase().replace(/[\\%_]/g, '\\$&');
    const rows = await tx.select({ id: products.id, name: products.name, unit: products.baseUnit, isActive: products.isActive, hasPieces: products.hasPieces })
      .from(products).where(term ? sql`${products.nameNorm} like ${`%${term}%`}` : undefined).orderBy(products.name);
    const result: BalanceRow[] = [];
    for (const p of rows) {
      const balance = balances.get(p.id) ?? { qty: 0, pieces: 0 };
      const isZero = balance.qty === 0 && balance.pieces === 0;
      if ((onlyNonZero || !p.isActive) && isZero) continue;
      const minQty = minBy.get(p.id) ?? null;
      result.push({ productId: p.id, productName: p.name, unit: p.unit, qty: balance.qty, pieces: p.hasPieces ? balance.pieces : null,
        minQty, belowMin: minQty !== null && balance.qty < minQty, negative: balance.qty < 0 });
    }
    return ok(result);
  });
}
