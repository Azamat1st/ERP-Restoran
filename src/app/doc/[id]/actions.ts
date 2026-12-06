'use server';

import { revalidatePath } from 'next/cache';
import { getDocument } from '@/domain/ledger';
import { cancelInventory, cancelRecent, cancelTransfer } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import { correctDocument, type CorrectionInput } from './correction';
import { approvedStockEdit } from './stockMonth';

// Server action исправления: сборка, права, причина, ревизия формы и пересчёт сверки — в домене; документ читается только чтобы выбрать вид.
// Документ закрытого месяца: правки и отмены несут `closedEditId` утверждённой просьбы (`approvedStockEdit`), без неё домен отвечает «месяц закрыт».
export async function correctDocumentAction(input: CorrectionInput) {
  return guardAction('doc.correctAfterReceipt', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const doc = await getDocument(ctx, { id: input.documentId });
    return doc.ok ? correctDocument(ctx, doc.data, { ...input, closedEditId: await approvedStockEdit(ctx, input.documentId) }) : doc;
  });
}

/** Отмена отгрузки или возврата на склад до приёмки (§7): права, статус и причину проверяет домен. */
export async function cancelTransferAction(input: { documentId: Id; reason: string }) {
  return guardAction('movement.cancelTransfer', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await cancelTransfer(ctx, { ...input, closedEditId: await approvedStockEdit(ctx, input.documentId) });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}

/** «Отменить запись» (выдача, выпуск, списание, возврат поставщику): автора в окне и учредителя различает домен. */
export async function cancelRecordAction(input: { documentId: Id; reason: string }) {
  return guardAction('movement.cancelRecent', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await cancelRecent(ctx, { ...input, closedEditId: await approvedStockEdit(ctx, input.documentId) });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}

/** Отмена инвентаризации из карточки документа: завершённую — только учредитель, с причиной (домен). */
export async function cancelInventoryAction(input: { documentId: Id; reason: string }) {
  return guardAction('movement.cancelInventory', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await cancelInventory(ctx, { inventoryId: input.documentId, reason: input.reason, closedEditId: await approvedStockEdit(ctx, input.documentId) });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}
