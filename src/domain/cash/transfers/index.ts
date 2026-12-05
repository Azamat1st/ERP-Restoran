// cash/transfers: передачи наличных (снятие кассы, акт приёма, пересчёт главной кассы), выдачи из главной кассы, расход менеджера.
export { confirmCashTransfer, rejectCashTransfer, type ConfirmResult } from './confirm';
export { createCashHandover, createCashPickup, getPickupForm, recordCashAudit, type BlindResult, type CreatedTransfer, type PickupForm } from './create';
export { decideMainCashIssue, decideTransferShortage, decideTransferShortageInternal, issueFromMainCash, recordManagerExpense, type IssueResult } from './mainCash';
export { getCashBook, getExpenseForm, type ExpenseForm, getCashSummary, getMainCash, handoverStateOf, listManagerCash, listTransfers, type BookRow, type CashSummary, type HandoverState, type MainCashView,
  type ManagerCashRow, type TransferListRow } from './read';
export { registerTransfers } from './register';
export type { TransferKind } from './shared';
export { getTransferAct, type TransferAct } from './act';
export { listServedDailyReports, type ServedDailyRow } from './daily';
