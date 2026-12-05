'use server';

import { listSupplierPurchases, returnToSupplier, type SupplierReturnInput } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

export async function supplierReturnAction(input: SupplierReturnInput) {
  return guardAction('movement.supplierReturn', async () => {
    const ctx = await currentCtx();
    return ctx ? returnToSupplier(ctx, input) : err('UNAUTHENTICATED');
  });
}

/** Закупки выбранного поставщика на эту точку — для необязательной ссылки. */
export async function supplierPurchasesAction(supplierId: Id) {
  return guardAction('movement.supplierPurchases', async () => {
    const ctx = await currentCtx();
    return ctx ? listSupplierPurchases(ctx, { supplierId }) : err('UNAUTHENTICATED');
  });
}
