// Кнопки операций на главной точки (§13, таблица «Главные экраны ролей») — по типу точки, в порядке спецификации.
// Таск 10 вставляет сюда свои маршруты (/l/issue, /l/output, /l/write-off, /l/supplier-return, /l/inventory) на их места.
import type { CexKind, LocationType } from '@/domain/platform/types';
import { NAV_BY_ID } from '@/ui/nav/registry';

/** `cexKind` — операция только цеха этого вида; `navId` — пункт меню её экрана: пока он `ready: false`, операции на главной нет. */
export type PointOperation = { href: string; labelKey: string; cexKind?: CexKind; navId?: string };

const REQUEST: PointOperation = { href: '/l/requests/new', labelKey: 'movement.home.op.request' };
const UNPLANNED: PointOperation = { href: '/l/receive/unplanned', labelKey: 'receiving.ui.home.unplanned' };
const SHIP_WITHOUT: PointOperation = { href: '/l/ship?kind=without_request', labelKey: 'movement.home.op.shipWithout' };
const RETURN: PointOperation = { href: '/l/ship?kind=return', labelKey: 'movement.home.op.returnToWarehouse' };
const STOCK: PointOperation = { href: '/l/stock', labelKey: 'movement.home.op.stock' };
const MY_REQUESTS: PointOperation = { href: '/l/requests', labelKey: 'movement.home.op.myRequests' };
const ISSUE: PointOperation = { href: '/l/issue', labelKey: 'movement.issue.title' };
const OUTPUT: PointOperation = { href: '/l/output', labelKey: 'movement.output.title' };
const WRITE_OFF: PointOperation = { href: '/l/write-off', labelKey: 'movement.writeOff.title' };
const SUPPLIER_RETURN: PointOperation = { href: '/l/supplier-return', labelKey: 'movement.supplierReturn.title' };
const INVENTORY: PointOperation = { href: '/l/inventory', labelKey: 'movement.inventory.button' };
/** Маркет: ревизия — та же инвентаризация (`shelf_count`), своя подпись; «Получено за период» — вкладка остатка (Общее решение 13). */
const MARKET_INVENTORY: PointOperation = { href: '/l/inventory', labelKey: 'movement.inventory.marketButton' };
const MARKET_RECEIVED: PointOperation = { href: '/l/stock?view=received', labelKey: 'movement.home.op.received' };
const CUTTING: PointOperation = { href: '/l/cutting', labelKey: 'common.docType.cutting', cexKind: 'meat', navId: 'wh_cutting' };
/** Отгрузка покупателю (решение 19 части A2B): склад и Маркет; на главной — пункт листа «Отгрузка» после прежних (Общее решение 13). */
const SALE: PointOperation = { href: '/l/sale', labelKey: 'sales.op.sale' };
const PRODUCTION: PointOperation = { href: '/l/production', labelKey: 'common.docType.production', cexKind: 'production', navId: 'wh_production' };

export const POINT_OPERATIONS: Record<LocationType, PointOperation[]> = {
  warehouse: [SHIP_WITHOUT, ISSUE, UNPLANNED, REQUEST, SUPPLIER_RETURN, WRITE_OFF, INVENTORY, STOCK, MY_REQUESTS, SALE],
  cex: [ISSUE, OUTPUT, CUTTING, PRODUCTION, SHIP_WITHOUT, UNPLANNED, REQUEST, RETURN, SUPPLIER_RETURN, WRITE_OFF, INVENTORY, STOCK, MY_REQUESTS],
  restaurant: [REQUEST, UNPLANNED, RETURN, { ...SHIP_WITHOUT, labelKey: 'movement.home.op.shipToPoint' }, WRITE_OFF,
    { href: '/l/stock', labelKey: 'movement.home.op.received' }, MY_REQUESTS],
  market: [REQUEST, UNPLANNED, RETURN, { ...SHIP_WITHOUT, labelKey: 'movement.home.op.shipToPoint' }, WRITE_OFF,
    MARKET_RECEIVED, STOCK, MARKET_INVENTORY, MY_REQUESTS, SALE],
};

export type OperationOptions = { includeNotReady?: boolean };

/** Операции места: у цеха — только своего вида (`cex_kind`) и только с готовым экраном. Звать её, а не `POINT_OPERATIONS` напрямую. */
export function operationsFor(type: LocationType, cexKind: CexKind | null = null, options: OperationOptions = {}): PointOperation[] {
  const kind = type === 'cex' ? cexKind : null;
  const isReady = (o: PointOperation) => !o.navId || options.includeNotReady === true || NAV_BY_ID.get(o.navId)?.ready === true;
  return POINT_OPERATIONS[type].filter((o) => (!o.cexKind || o.cexKind === kind) && isReady(o));
}
