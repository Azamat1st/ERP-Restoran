// sales: покупатели (САЛОМ и другие), цены покупателю, отгрузка покупателю и запись его долга («Границы» → sales).
// Браузерный код импортирует только './types'.
export * from './types';
export { createCustomer, customerIdByInn, getCustomer, listCustomerOptions, listCustomers, setCustomerActive, updateCustomer } from './customers';
export { customerPricesAt, getCustomerPrices, setCustomerPrices } from './prices';
export { acceptSale, cancelSale, correctSale, createSale, saleTotal } from './sale';
export { getSale } from './saleView';
export { saleInvoiceXlsx, type SaleInvoiceFile } from './invoice';
export { acceptedOnOf, addCustomerDebtAdjustment, applyCustomerBankPayment, customerDebtsSql, getCustomerDebt, listCustomerDebtTotals, lockCustomer, plusDays,
  recordSaleDebt, saleDebtOf, type CustomerDebtRow } from './debts';
export { saleSourceOf } from './source';
export { AWAIT_ACCEPTANCE_SOURCE } from './register';
