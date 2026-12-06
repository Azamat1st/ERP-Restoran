// sales: покупатели (САЛОМ и другие), цены покупателю; дальше — отгрузка покупателю и его долг («Границы» → sales).
// Браузерный код импортирует только './types'.
export * from './types';
export { createCustomer, getCustomer, listCustomers, setCustomerActive, updateCustomer } from './customers';
export { customerPricesAt, getCustomerPrices, setCustomerPrices } from './prices';
