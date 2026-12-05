// money: денежное ядро — места денег, денежные документы, движения только на вставку, `MONEY_FLOW_RULE`, утверждения,
// закрытые периоды, начальные остатки, «Где деньги». Справочники денег (ИП, счета, терминалы…) добавляет таск справочников.
// Браузерный код импортирует только './types'.
export * from './types';
export { moneyScope, scopeCoversLegalEntity, scopeCoversLocation, type MoneyScope } from './scope';
export {
  commissionOf, ddsSectionSql, flowPnlSql, FREE_NEGATIVE_PLACES, MONEY_FLOW_RULE, moneyBalanceSql, NO_NEGATIVE_PLACES, type FlowRule,
} from './flow';
export { ensurePlace, placeKeyOf } from './places';
export { MONEY_LOCK_NAMESPACE, postMoneyMovements, reverseMoneyMovements, type PostMovementsArgs } from './movements';
export {
  businessDateOf, confirmMoneyDoc, createMoneyDoc, MONEY_DOC_TRANSITIONS, transitionMoneyDoc, type MoneyDocDraft, type TransitionArgs,
} from './docs';
export { approvalState, planFor, recordApproval, requireApproval, type RecordApprovalArgs } from './approvals';
export { assertPeriodOpen, closePeriod, findClosedPeriod } from './periods';
export { decideClosedEdit, requestClosedEdit, type ClosedEditRequest, type ClosedEditResult } from './closedEdit';
export { postOpeningBalance, type OpeningBalanceInput, type OpeningBalanceResult } from './opening';
export { getWhereMoney, type WhereGroup, type WhereMoney, type WherePlace } from './where';
