// Кнопки операций на главной точки (§13, таблица «Главные экраны ролей») — по типу точки, в порядке спецификации.
// Таск 10 вставляет сюда свои маршруты (/l/issue, /l/output, /l/write-off, /l/supplier-return, /l/inventory) на их места.
import type { LocationType } from '@/domain/platform/types';

export type PointOperation = { href: string; labelKey: string };

const REQUEST: PointOperation = { href: '/l/requests/new', labelKey: 'movement.home.op.request' };
const UNPLANNED: PointOperation = { href: '/l/receive/unplanned', labelKey: 'receiving.ui.home.unplanned' };
const SHIP_WITHOUT: PointOperation = { href: '/l/ship?kind=without_request', labelKey: 'movement.home.op.shipWithout' };
const RETURN: PointOperation = { href: '/l/ship?kind=return', labelKey: 'movement.home.op.returnToWarehouse' };
const STOCK: PointOperation = { href: '/l/stock', labelKey: 'movement.home.op.stock' };
const MY_REQUESTS: PointOperation = { href: '/l/requests', labelKey: 'movement.home.op.myRequests' };

export const POINT_OPERATIONS: Record<LocationType, PointOperation[]> = {
  warehouse: [SHIP_WITHOUT, UNPLANNED, REQUEST, STOCK, MY_REQUESTS],
  cex: [SHIP_WITHOUT, UNPLANNED, REQUEST, RETURN, STOCK, MY_REQUESTS],
  restaurant: [REQUEST, UNPLANNED, RETURN, { ...SHIP_WITHOUT, labelKey: 'movement.home.op.shipToPoint' },
    { href: '/l/stock', labelKey: 'movement.home.op.received' }, MY_REQUESTS],
  market: [REQUEST, UNPLANNED, RETURN, { ...SHIP_WITHOUT, labelKey: 'movement.home.op.shipToPoint' },
    { href: '/l/stock', labelKey: 'movement.home.op.received' }, MY_REQUESTS],
};
