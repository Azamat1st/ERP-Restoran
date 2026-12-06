'use server';

import { revalidatePath } from 'next/cache';
import { err } from '@/domain/platform/result';
import type { Id, LocalDate } from '@/domain/platform/types';
import { type DelayReason, reportDeliveryDelay } from '@/domain/purchasing';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

export type ShiftDeliveryInput = { documentId: Id; newPromisedDate: LocalDate | null; reasonCode: DelayReason; reasonText: string | null };

/** «Перенести срок» заказа поставщику (R27): права, статус, даты и причину проверяет домен; ключ повтора — от формы. */
export async function reportDeliveryDelayAction(idempotencyKey: string, input: ShiftDeliveryInput) {
  return guardAction('purchasing.reportDeliveryDelay', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await reportDeliveryDelay(ctx, { idempotencyKey, ...input });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}
