'use server';

import { revalidatePath } from 'next/cache';
import { importProductsCommit } from '@/domain/catalog';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import type { ActionResponse } from '@/ui/kit/submit';

/** «Записать» предпросмотр импорта: одной транзакцией или ничего (CONFLICT при ошибках). */
export async function commitImportAction(previewId: string): Promise<ActionResponse<{ created: number; updated: number }>> {
  return guardAction('catalog.import.commit', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await importProductsCommit(ctx.data, { previewId });
    if (result.ok) revalidatePath('/a/directory/products');
    return result;
  });
}
