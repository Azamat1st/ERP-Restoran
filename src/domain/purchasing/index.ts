// purchasing: главная закупщика, данные для офлайна, проверка и сохранение закупки, задачи, история цен, текст заказа («Границы» → purchasing).
// Браузерный код импортирует только './types' и './warnings'.
export * from './types';
export { computePurchaseWarnings, lineBaseQty, lineSum } from './warnings';
export { cancelPurchase, cancelPurchaseInTx, checkPurchase, correctPurchase, preparePurchase, submitInTx, submitPurchase } from './purchases';
export { allocate, type TaskAllocation } from './allocation';
export { cancelTask, cancelTasksForRequestLines, createTasks, listTasks, releaseTask, takeTask } from './tasks';
export { getPriceHistory, getPurchaseBootstrap, getPurchaserHome, shareText } from './reads';
export { submitPurchaseWithPhotos, type PurchasePhotoUpload } from './with-photos';
export { ensureMinStockTask } from './minStock';
