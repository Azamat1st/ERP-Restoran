import type { PaymentAllocation } from '@/domain/payables/requests/types';

/** Открытая накладная поставщика для выбора в форме заявки (из книги долгов). */
export type OpenInvoice = { entryId: string; supplierId: string; legalEntityId: string | null; invoiceNumber: string | null; businessDate: string; remaining: number };

/** Распределение суммы заявки по отмеченным накладным по порядку: каждой — не больше остатка; если сумму уменьшили, хвост отпадает. Пусто — заявка без привязки. */
export function allocateAmount(picked: readonly OpenInvoice[], amount: number): PaymentAllocation[] {
  let left = amount;
  const plan: PaymentAllocation[] = [];
  for (const inv of picked) {
    if (left <= 0) break;
    const part = Math.min(left, inv.remaining);
    plan.push({ invoiceEntryId: inv.entryId, amount: part });
    left -= part;
  }
  return plan;
}
