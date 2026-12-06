'use server';

import { revalidatePath } from 'next/cache';
import { closeStockMonth } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** «Закрыть месяц» по товару (решение 6.7 части A1): право и «только прошедший месяц» решает домен. */
export async function closeStockMonthAction(input: { month: string }) {
  return guardAction('movement.closeStockMonth', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await closeStockMonth(ctx, input);
    if (result.ok) revalidatePath('/a/stock-months');
    return result;
  });
}
