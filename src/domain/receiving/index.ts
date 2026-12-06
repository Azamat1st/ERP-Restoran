// receiving: «ждут приёмки», слепой лист, подтверждение, накладная, пересчёт, приход без заказа, сравнение, пересчёт сверки, сроки.
// Браузерный код импортирует только './types' и './tolerance'.
export * from './types';
export { isWithinTolerance, tolerancePct, type ToleranceProduct, type ToleranceSource } from './tolerance';
export { getBlindSheet, listAwaitingReceipt } from './awaiting';
export { confirmReceipt, receiveUnplanned } from './confirm';
export { getInvoiceSheet, submitInvoice } from './invoice';
export { correctReceipt, recomputeForIncoming, recount } from './recount';
export { runOverdueCheck } from './overdue';
export { getComparison, getIncomingComparison, resolveDiscrepancy } from './resolve';
export { setDiscrepancyReasons } from './reasons';
export { findOpenInventoryDiscrepancy, recordInventoryDifferences, supersedeInventoryDifferences, type InventoryDifferenceLine } from './inventory';
