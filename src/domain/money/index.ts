// money: денежное ядро — места денег, денежные документы, движения только на вставку, `MONEY_FLOW_RULE`, утверждения,
// закрытые периоды, начальные остатки, «Где деньги», справочники денег (ИП, счета, терминалы, статьи, план — `./refs`).
// Браузерный код импортирует только './types'.
export * from './types';
export { moneyScope, scopeCoversLegalEntity, scopeCoversLocation, type MoneyScope } from './scope';
export {
  commissionOf, ddsSectionSql, externalFlowSql, flowPnlSql, FREE_NEGATIVE_PLACES, MONEY_FLOW_RULE, moneyBalanceSql, NO_NEGATIVE_PLACES, type FlowRule,
} from './flow';
export { ensurePlace, placeKeyOf } from './places';
export { MONEY_LOCK_NAMESPACE, postMoneyMovements, reverseMoneyMovements, type PostMovementsArgs } from './movements';
export {
  businessDateOf, confirmMoneyDoc, createMoneyDoc, MONEY_DOC_TRANSITIONS, transitionMoneyDoc, type MoneyDocDraft, type TransitionArgs,
} from './docs';
export { approvalState, approvalVacancy, planFor, recordApproval, requireApproval, type RecordApprovalArgs } from './approvals';
export { assertPeriodOpen, closePeriod, findClosedPeriod } from './periods';
export { assertClosedEditPermit, decideClosedEdit, decideClosedEditInternal, requestClosedEdit, requestClosedEditInternal, type ClosedEditRequest, type ClosedEditRequestArgs, type ClosedEditResult } from './closedEdit';
export { checkClosedEditPermit, closedEditRequestData, type ClosedEditData } from './closedEditPermit';
export { postOpeningBalance, type OpeningBalanceInput, type OpeningBalanceResult } from './opening';
export { getWhereMoney, type WhereGroup, type WhereMoney, type WherePlace } from './where';
export * from './refs';
export { getMoneyDocCard, type MoneyDocCard } from './card';
export { allocateByRevenue, checkExpenseDuplicate, checkOtherIncome, getGeneralExpenseShares, type GeneralExpenseShares, type Share } from './incomeExpense';
