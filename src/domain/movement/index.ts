// movement: главная точки, заявки, сборка, отгрузка, возвраты на склад («Границы» → movement). Браузерный код импортирует только './types'.
export * from './types';
export { cancelRequest, closeRequestRemainder, createRequest, getRequest } from './requests';
export { runRequestOverdueCheck } from './requestOverdue';
export { cancelTransfer, correctTransfer, getPickList, isSenderSide, ship } from './ship';
export { getLocationHome } from './home';
export { issueToWorker } from './issue';
export { recordOutput } from './output';
export { writeOff } from './writeOff';
export { returnToSupplier } from './supplierReturn';
export { cancelRecent, cancelRecordRights, type CancelRecordRights } from './cancelRecent';
export { cancelInventory, finishInventory, getInventory, saveInventoryCounts, startInventory } from './inventory';
export { closeStockMonth, getStockEditState, listStockMonths, previousStockMonth, requestStockEdit, STOCK_MONTHS_SHOWN, type StockEditPermit, type StockEditState, type StockMonthRow } from './stockMonth';
export { getPointStock, type BlindStockRow, type PointStock } from './pointStock';
// для sales (отгрузка покупателю): строки документа в базовой единице — без копии правила (остальное — строкой ниже, общее с production)
export { docLines } from './stockOps';
export { listSupplierPurchases } from './supplierPurchases';
// для production (условие ревью 03): помощники записи товара — только через публичное API модуля
export { afterDecrease, overdraftRefusal, pointOf, pointOfType, replayPosted } from './stockOps';
export { activeWorkers, baseQty, loadProducts, photosOwned } from './common';
export { isBookHidden } from './pointStock';
