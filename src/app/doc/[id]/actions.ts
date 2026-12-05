'use server';

import { revalidatePath } from 'next/cache';
import { getDocument } from '@/domain/ledger';
import { cancelTransfer } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import { correctDocument, type CorrectionInput } from './correction';

// Server action исправления: сборка, права, причина, ревизия формы и пересчёт сверки — в домене; документ читается только чтобы выбрать вид.
export async function correctDocumentAction(input: CorrectionInput) {
  return guardAction('doc.correctAfterReceipt', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const doc = await getDocument(ctx, { id: input.documentId });
    return doc.ok ? correctDocument(ctx, doc.data, input) : doc;
  });
}

/** Отмена отгрузки или возврата на склад до приёмки (§7): права, статус и причину проверяет домен. */
export async function cancelTransferAction(input: { documentId: Id; reason: string }) {
  return guardAction('movement.cancelTransfer', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await cancelTransfer(ctx, input);
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}
