// Типы заявок на оплату, безопасные для браузера.
export type PaymentRequestStatus = 'submitted' | 'checked' | 'approved' | 'sent' | 'paid' | 'rejected' | 'returned' | 'cancelled';
export type PaymentAllocation = { invoiceEntryId: string; amount: number };
export type PaymentRequestAllocationRow = PaymentAllocation & { invoiceNumber: string | null; businessDate: string };
export type PaymentRequestRow = {
  id: string; number: string; status: PaymentRequestStatus; supplierId: string | null; payeeName: string; payeeInn: string | null; amount: number;
  legalEntityId: string; legalEntityName: string; locationId: string | null; locationName: string | null; purpose: string; dueDate: string; overdue: boolean;
  invoiceFileId: string | null; authorUserId: string; authorName: string; createdAt: string; sentAt: string | null;
  /** Следующий шаг утверждения (`check` | `approve`) или null; план — сколько шагов нужно. */
  nextStep: 'check' | 'approve' | null; steps: number; roleVacant: boolean;
  /** Накладные поставщика, под которые заявка (пусто — заявка без привязки). */
  allocations: PaymentRequestAllocationRow[];
};
export type CalendarDay = { date: string; total: number; items: PaymentRequestRow[] };
export type PaymentCalendar = { today: string; overdue: PaymentRequestRow[]; overdueTotal: number; days: CalendarDay[]; total: number };
export const CALENDAR_DAYS = 14;
