'use server';

import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { confirmReceipt, type InvoiceLineInput, type ReceiptLineInput, receiveUnplanned, recount, type RecountLineInput,
  submitInvoice } from '@/domain/receiving';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions приёмки: только зовут команды домена (права, точка и слепота — там) и возвращают их Result.
// Сессию только читают: обновление cookie перерисовало бы страницу посреди шага.

export async function confirmReceiptAction(input: { idempotencyKey: string; documentId: Id; lines: ReceiptLineInput[]; photoIds: Id[];
  clientCreatedAt: string }) {
  return guardAction('receiving.confirmReceipt', async () => {
    const ctx = await currentCtx();
    return ctx ? confirmReceipt(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function receiveUnplannedAction(input: { idempotencyKey: string; supplierId: Id; lines: ReceiptLineInput[]; photoIds: Id[];
  clientCreatedAt: string }) {
  return guardAction('receiving.receiveUnplanned', async () => {
    const ctx = await currentCtx();
    return ctx ? receiveUnplanned(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function submitInvoiceAction(input: { receiptId: Id; invoiceNumber: string; photoIds: Id[]; lines: InvoiceLineInput[];
  invoiceTotal: number | null }) {
  return guardAction('receiving.submitInvoice', async () => {
    const ctx = await currentCtx();
    return ctx ? submitInvoice(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function recountAction(input: { idempotencyKey: string; receiptId: Id; lines: RecountLineInput[] }) {
  return guardAction('receiving.recount', async () => {
    const ctx = await currentCtx();
    return ctx ? recount(ctx, input) : err('UNAUTHENTICATED');
  });
}
