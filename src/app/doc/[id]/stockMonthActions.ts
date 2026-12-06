'use server';

import { revalidatePath } from 'next/cache';
import { requestStockEdit } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** «Попросить разрешение» / «Открыть для правки» на документе закрытого месяца: права, причину и состояние месяца решает домен. */
export async function requestStockEditAction(idempotencyKey: string, input: { documentId: Id; reason: string }) {
  return guardAction('movement.requestStockEdit', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await requestStockEdit(ctx, { idempotencyKey, ...input });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}
