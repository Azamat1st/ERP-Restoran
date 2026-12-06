'use server';

import { setInvoiceDueDate } from '@/domain/payables';
import { err } from '@/domain/platform/result';
import type { Id, LocalDate } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** «Изменить срок» накладной (R37): право, остаток и дату проверяет домен; ключ повтора — от листа. */
export async function setInvoiceDueDateAction(idempotencyKey: string, input: { invoiceEntryId: Id; dueDate: LocalDate }) {
  return guardAction('debts.setDueDate', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    return setInvoiceDueDate(ctx, { idempotencyKey, ...input });
  });
}
