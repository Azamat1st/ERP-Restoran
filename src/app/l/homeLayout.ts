// Плитки главной точки (U.3.5): данные, а не разметка. Кнопки операций остаются в `POINT_OPERATIONS` — здесь только то, как
// они разложены по плиткам и листам выбора. Любая операция точки достижима с главной: плиткой, пунктом листа или строкой действия.
import type { IconName } from '@/ui/kit/Icon';
import type { CexKind, LocationType } from '@/domain/platform/types';
import { type OperationOptions, operationsFor, POINT_OPERATIONS, type PointOperation } from './operations';

/** Пункт листа выбора. `count: 'awaiting'` — число «Ждут приёмки» в скобках. */
export type SheetEntry = { href: string; labelKey: string; count?: 'awaiting' };
export type HomeTile = {
  id: string;
  labelKey: string;
  icon: IconName;
  /** Прямая ссылка; у плитки с листом её нет. */
  href?: string;
  sheet?: SheetEntry[];
  /** Число дел на плитке. */
  count?: 'awaiting';
};

/** Операция «Новая заявка» у склада и цеха лежит в «Заявках» (там главная кнопка), а не на главной. */
export const REQUEST_VIA_LIST = '/l/requests/new';
/** Сколько плиток на главной (U-17). */
export const MAX_HOME_TILES = 8;

const AWAITING_ENTRY: SheetEntry = { href: '/tasks?source=receiving.await', labelKey: 'receiving.ui.home.awaiting', count: 'awaiting' };
const NO_ORDER: SheetEntry = { href: '/l/receive/unplanned', labelKey: 'movement.home.tile.noOrder' };

/** Операция точки по адресу — подпись берётся оттуда же, где её берут кнопки (без копии строки). */
function op(type: LocationType, href: string): PointOperation {
  const found = POINT_OPERATIONS[type].find((o) => o.href === href);
  if (!found) throw new Error(`point home: у точки ${type} нет операции ${href}`);
  return found;
}
const entry = (type: LocationType, href: string): SheetEntry => ({ href, labelKey: op(type, href).labelKey });
const direct = (type: LocationType, id: string, labelKey: string, icon: IconName, href: string): HomeTile => {
  op(type, href);
  return { id, labelKey, icon, href };
};

/**
 * Плитка выдачи цеха. Пока у вида цеха нет готовой операции (разделка, выпуск по рецепту), — прежняя «Выдача».
 * С ней — лист «Производство»: первым пунктом прежняя выдача (Общее решение 13), затем «Выпуск» и операция вида.
 */
function produceTile(type: 'warehouse' | 'cex', cexKind: CexKind | null, options: OperationOptions): HomeTile {
  const kindOps = type === 'cex' ? operationsFor(type, cexKind, options).filter((o) => o.cexKind) : [];
  if (kindOps.length === 0) return direct(type, 'issue', 'movement.home.tile.issue', 'users', '/l/issue');
  return { id: 'produce', labelKey: 'movement.home.tile.produce', icon: 'factory',
    sheet: [entry(type, '/l/issue'), entry(type, '/l/output'), ...kindOps.map((o) => entry(type, o.href))] };
}

const RECEIVE = (): HomeTile => ({ id: 'receive', labelKey: 'movement.home.tile.receive', icon: 'package', count: 'awaiting', sheet: [AWAITING_ENTRY, NO_ORDER] });

function restaurantTiles(type: 'restaurant' | 'market'): HomeTile[] {
  return [
    RECEIVE(),
    direct(type, 'requests', 'movement.home.tile.requests', 'shopping-cart', '/l/requests'),
    direct(type, 'writeOff', 'movement.writeOff.title', 'trash', '/l/write-off'),
    { id: 'ship', labelKey: 'movement.home.tile.ship', icon: 'transfer', sheet: [entry(type, '/l/ship?kind=return'), entry(type, '/l/ship?kind=without_request'),
      ...(type === 'market' ? [entry(type, '/l/sale')] : [])] },
    type === 'market' ? marketStockTile() : { id: 'stock', labelKey: 'nav.myStock', icon: 'warehouse', href: op(type, '/l/stock').href },
  ];
}

/** Маркет — точка с остатком: плитка «Товары магазина» стала листом; первым — прежнее «Получено за период» (Общее решение 13). */
function marketStockTile(): HomeTile {
  return { id: 'stock', labelKey: 'nav.marketStock', icon: 'warehouse',
    sheet: [entry('market', '/l/stock?view=received'), entry('market', '/l/stock'), entry('market', '/l/inventory')] };
}

/** Склад: плитка «Отгрузка» стала листом; первым — прежняя отгрузка в точку с прежней подписью, затем «Покупателю» (Общее решение 13). */
function warehouseShipTile(): HomeTile {
  return { id: 'ship', labelKey: 'movement.home.tile.ship', icon: 'transfer',
    sheet: [entry('warehouse', '/l/ship?kind=without_request'), entry('warehouse', '/l/sale')] };
}

function stockTiles(type: 'warehouse' | 'cex', cexKind: CexKind | null, options: OperationOptions): HomeTile[] {
  const hasReturnSheet = type === 'cex';
  return [
    RECEIVE(),
    type === 'warehouse' ? warehouseShipTile() : direct(type, 'ship', 'movement.home.tile.ship', 'transfer', '/l/ship?kind=without_request'),
    produceTile(type, cexKind, options),
    direct(type, 'writeOff', 'movement.writeOff.title', 'trash', '/l/write-off'),
    hasReturnSheet
      ? { id: 'return', labelKey: 'movement.home.tile.return', icon: 'undo', sheet: [entry(type, '/l/ship?kind=return'), entry(type, '/l/supplier-return')] }
      : direct(type, 'return', 'movement.home.tile.return', 'undo', '/l/supplier-return'),
    direct(type, 'inventory', 'movement.inventory.button', 'clipboard', '/l/inventory'),
    direct(type, 'stock', 'movement.home.tile.stock', 'warehouse', '/l/stock'),
    direct(type, 'requests', 'movement.home.tile.requests', 'shopping-cart', '/l/requests'),
  ];
}

/**
 * Плитки главной по типу точки и виду цеха, в порядке спецификации (U.3.5). Остальные плитки ресторана (отчёт, расходы, сотрудники)
 * добавляет реестр меню. `includeNotReady` — как у `navFor`: для проверки раскладки до готовности экранов.
 */
export function homeTiles(type: LocationType, cexKind: CexKind | null = null, options: OperationOptions = {}): HomeTile[] {
  return type === 'warehouse' || type === 'cex' ? stockTiles(type, cexKind, options) : restaurantTiles(type);
}

/** Адреса, достижимые с главной без дополнительных экранов: плитки, пункты листов и действие роли (`actionHref`). */
export function reachableFromHome(type: LocationType, actionHrefs: string[], cexKind: CexKind | null = null, options: OperationOptions = {}): Set<string> {
  const hrefs = homeTiles(type, cexKind, options).flatMap((t) => (t.sheet ? t.sheet.map((e) => e.href) : t.href ? [t.href] : []));
  return new Set([...hrefs, ...actionHrefs]);
}

/** Где на главной лежит операция: плитка и (если есть) пункт листа. Для e2e: обход «каждая кнопка точки нажимается». */
export function homePathOf(type: LocationType, href: string, cexKind: CexKind | null = null, options: OperationOptions = {})
  : { tileId: string; inSheet: boolean; entryLabelKey?: string } | null {
  for (const tile of homeTiles(type, cexKind, options)) {
    if (tile.href === href) return { tileId: tile.id, inSheet: false };
    const entry = tile.sheet?.find((e) => e.href === href);
    if (entry) return { tileId: tile.id, inSheet: true, entryLabelKey: entry.labelKey };
  }
  return null;
}
