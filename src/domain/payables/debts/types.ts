// Типы долгов поставщикам, безопасные для браузера.
export type DebtInvoiceRow = { entryId: string; supplierId: string; supplierName: string; kind: 'invoice' | 'expense_on_credit' | 'opening'; legalEntityId: string | null;
  locationId: string | null; invoiceNumber: string | null; businessDate: string; dueDate: string | null; amount: number; paid: number; remaining: number; overdue: boolean; dueThisWeek: boolean };
export type SupplierDebtSummary = { supplierId: string; supplierName: string; debt: number; overdue: number; dueThisWeek: number; credit: number; invoices: DebtInvoiceRow[] };
export type SupplierDebtsView = { suppliers: SupplierDebtSummary[]; totals: { debt: number; overdue: number; dueThisWeek: number } };
