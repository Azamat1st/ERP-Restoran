// Закупки поставщика на эту точку — для необязательной ссылки в возврате поставщику (§10): свежие, без отменённых.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { uuid } from './common';
import { pointOf, pointOfType, STOCK_POINTS } from './stockOps';
import type { SupplierPurchaseRef } from './types';

const RECENT_DAYS = 60;
const DAY_MS = 86_400_000;
const LIMIT = 20;

/** Склад или цех: закупки этого поставщика с доставкой на выбранную точку за RECENT_DAYS, новые сверху. */
export async function listSupplierPurchases(ctx: Ctx, input: { supplierId: Id }): Promise<Result<SupplierPurchaseRef[]>> {
  const at = pointOf(ctx, 'supplier_return.create');
  if (!at) return err('FORBIDDEN');
  const parsed = z.object({ supplierId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const since = new Date(ctx.now.getTime() - RECENT_DAYS * DAY_MS).toISOString();
  return withTx(async (tx) => {
    if (!(await pointOfType(tx, at, STOCK_POINTS))) return err('FORBIDDEN');
    const found = await tx.execute(sql`SELECT id::text AS id, number, created_at AS at FROM documents
      WHERE type = 'purchase' AND status <> 'cancelled' AND supplier_id = ${parsed.data.supplierId}
        AND coalesce(to_location_id, location_id) = ${at} AND created_at >= ${since}::timestamptz
      ORDER BY created_at DESC LIMIT ${LIMIT}`);
    const rows = found.rows as { id: string; number: number; at: Date | string }[];
    return ok(rows.map((r) => ({ documentId: r.id, number: Number(r.number), createdAt: new Date(r.at).toISOString() })));
  });
}
