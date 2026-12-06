// Плитки главной точки (U.3.5): данные, а не разметка. Кнопки операций остаются в `POINT_OPERATIONS` — здесь только то, как
// они разложены по плиткам и листам выбора. Любая операция точки достижима с главной: плиткой, пунктом листа или строкой действия.
import type { IconName } from '@/ui/kit/Icon';
import type { LocationType } from '@/domain/platform/types';
import { POINT_OPERATIONS, type PointOperation } from './operations';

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

const RECEIVE = (): HomeTile => ({ id: 'receive', labelKey: 'movement.home.tile.receive', icon: 'package', count: 'awaiting', sheet: [AWAITING_ENTRY, NO_ORDER] });

function restaurantTiles(type: 'restaurant' | 'market'): HomeTile[] {
  return [
    RECEIVE(),
    direct(type, 'requests', 'movement.home.tile.requests', 'shopping-cart', '/l/requests'),
    direct(type, 'writeOff', 'movement.writeOff.title', 'trash', '/l/write-off'),
    { id: 'ship', labelKey: 'movement.home.tile.ship', icon: 'transfer', sheet: [entry(type, '/l/ship?kind=return'), entry(type, '/l/ship?kind=without_request')] },
    { id: 'stock', labelKey: type === 'market' ? 'nav.marketStock' : 'nav.myStock', icon: 'warehouse', href: op(type, '/l/stock').href },
  ];
}

function stockTiles(type: 'warehouse' | 'cex'): HomeTile[] {
  const hasReturnSheet = type === 'cex';
  return [
    RECEIVE(),
    direct(type, 'ship', 'movement.home.tile.ship', 'transfer', '/l/ship?kind=without_request'),
    direct(type, 'issue', 'movement.home.tile.issue', 'users', '/l/issue'),
    direct(type, 'writeOff', 'movement.writeOff.title', 'trash', '/l/write-off'),
    hasReturnSheet
      ? { id: 'return', labelKey: 'movement.home.tile.return', icon: 'undo', sheet: [entry(type, '/l/ship?kind=return'), entry(type, '/l/supplier-return')] }
      : direct(type, 'return', 'movement.home.tile.return', 'undo', '/l/supplier-return'),
    direct(type, 'inventory', 'movement.inventory.button', 'clipboard', '/l/inventory'),
    direct(type, 'stock', 'movement.home.tile.stock', 'warehouse', '/l/stock'),
    direct(type, 'requests', 'movement.home.tile.requests', 'shopping-cart', '/l/requests'),
  ];
}

/** Плитки главной по типу точки, в порядке спецификации (U.3.5). Остальные плитки ресторана (отчёт, расходы, сотрудники) добавляет реестр меню. */
export function homeTiles(type: LocationType): HomeTile[] {
  const tiles = type === 'warehouse' || type === 'cex' ? stockTiles(type) : restaurantTiles(type);
  return tiles;
}

/** Адреса, достижимые с главной без дополнительных экранов: плитки, пункты листов и действие роли (`actionHref`). */
export function reachableFromHome(type: LocationType, actionHrefs: string[]): Set<string> {
  const hrefs = homeTiles(type).flatMap((t) => (t.sheet ? t.sheet.map((e) => e.href) : t.href ? [t.href] : []));
  return new Set([...hrefs, ...actionHrefs]);
}

/** Где на главной лежит операция: плитка и (если есть) пункт листа. Для e2e: обход «каждая кнопка точки нажимается». */
export function homePathOf(type: LocationType, href: string): { tileId: string; inSheet: boolean; entryLabelKey?: string } | null {
  for (const tile of homeTiles(type)) {
    if (tile.href === href) return { tileId: tile.id, inSheet: false };
    const entry = tile.sheet?.find((e) => e.href === href);
    if (entry) return { tileId: tile.id, inSheet: true, entryLabelKey: entry.labelKey };
  }
  return null;
}
