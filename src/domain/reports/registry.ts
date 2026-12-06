// Реестр REPORTS: по файлу на каждый из 25 отчётов §12 (defs/<reportId>.ts). Запрос заполняет таск-владелец данных.
import type { ReportDefinition, ReportId } from './types';
import { alerts } from './defs/alerts';
import { balances } from './defs/balances';
import { discrepancies } from './defs/discrepancies';
import { inventories } from './defs/inventories';
import { market_revisions } from './defs/market_revisions';
import { issues_output } from './defs/issues_output';
import { cutting } from './defs/cutting';
import { production } from './defs/production';
import { journal } from './defs/journal';
import { locations_compare } from './defs/locations_compare';
import { location_daily } from './defs/location_daily';
import { locations } from './defs/locations';
import { min_stock } from './defs/min_stock';
import { my_history } from './defs/my_history';
import { my_purchases } from './defs/my_purchases';
import { my_requests } from './defs/my_requests';
import { period_summary } from './defs/period_summary';
import { payroll_taxes } from './defs/payroll_taxes';
import { pluses_minuses } from './defs/pluses_minuses';
import { price_history } from './defs/price_history';
import { products } from './defs/products';
import { purchasers } from './defs/purchasers';
import { purchases } from './defs/purchases';
import { receipts } from './defs/receipts';
import { received } from './defs/received';
import { requests } from './defs/requests';
import { suggestions } from './defs/suggestions';
import { supplier_receipts } from './defs/supplier_receipts';
import { suppliers } from './defs/suppliers';
import { transfers } from './defs/transfers';
import { users } from './defs/users';
import { workers } from './defs/workers';
import { advances } from './defs/advances';
import { daily_reports } from './defs/daily_reports';
import { officialPayRegister } from './defs/official_pay_register';
import { payrollPayouts } from './defs/payroll_payouts';
import { expenses } from './defs/expenses';
import { incomes } from './defs/incomes';
import { rent } from './defs/rent';
import { cardReconciliation } from './defs/card_reconciliation';
import { founder_payouts } from './defs/founder_payouts';
import { bank_lines } from './defs/bank_lines';
import { payment_requests } from './defs/payment_requests';
import { inter_entity_debts } from './defs/inter_entity_debts';
import { employee_debts } from './defs/employee_debts';
import { payroll_fot } from './defs/payroll_fot';
import { cash_transfers } from './defs/cash_transfers';
import { cash_book } from './defs/cash_book';
import { cash_discrepancies } from './defs/cash_discrepancies';
import { money_flow } from './defs/money_flow';
import { pnl } from './defs/pnl';
import { supplier_debts } from './defs/supplier_debts';
import { customer_debts } from './defs/customer_debts';
import { MONEY_PENDING_REPORTS } from './defs/moneyPending';
import { point_cash } from './defs/point_cash';
import { write_offs_returns } from './defs/write_offs_returns';

export const REPORTS: Record<ReportId, ReportDefinition> = {
  ...(MONEY_PENDING_REPORTS as Record<ReportId, ReportDefinition>),
  advances,
  bank_lines,
  payment_requests,
  inter_entity_debts,
  employee_debts,
  payroll_fot,
  cash_transfers,
  cash_book,
  cash_discrepancies,
  money_flow,
  pnl,
  supplier_debts,
  customer_debts,
  official_pay_register: officialPayRegister,
  payroll_payouts: payrollPayouts,
  daily_reports,
  expenses,
  incomes,
  rent,
  card_reconciliation: cardReconciliation,
  founder_payouts,
  alerts,
  balances,
  discrepancies,
  inventories,
  market_revisions,
  issues_output,
  cutting,
  production,
  journal,
  location_daily,
  point_cash,
  locations,
  locations_compare,
  min_stock,
  my_history,
  my_purchases,
  my_requests,
  period_summary,
  payroll_taxes,
  pluses_minuses,
  price_history,
  products,
  purchasers,
  purchases,
  receipts,
  received,
  requests,
  suggestions,
  supplier_receipts,
  suppliers,
  transfers,
  users,
  workers,
  write_offs_returns,
};
