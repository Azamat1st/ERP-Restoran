import { describe, expect, it } from 'vitest';
import type { LocationType } from '@/domain/platform/types';
import { homePathOf, homeTiles, MAX_HOME_TILES, reachableFromHome, REQUEST_VIA_LIST } from './homeLayout';
import { POINT_OPERATIONS } from './operations';

const TYPES: LocationType[] = ['restaurant', 'market', 'warehouse', 'cex'];
// Действие роли над карточкой: у ресторана и Маркета — форма новой заявки, у цеха — «Выпуск», у склада — первая заявка очереди.
const ACTION: Record<LocationType, string[]> = { restaurant: ['/l/requests/new'], market: ['/l/requests/new'], warehouse: [], cex: ['/l/output'] };

describe('главная точки: каждая операция POINT_OPERATIONS достижима с главной', () => {
  for (const type of TYPES) {
    it(`${type}: плитка, пункт листа или действие роли`, () => {
      const reachable = reachableFromHome(type, ACTION[type]);
      const missing = POINT_OPERATIONS[type].map((o) => o.href).filter((href) => !reachable.has(href));
      // «Новая заявка» склада и цеха — главная кнопка списка «Заявки» (плитка ведёт туда): на один экран дальше, как в спецификации.
      expect(missing.filter((href) => href !== REQUEST_VIA_LIST || !reachable.has('/l/requests'))).toEqual([]);
    });
    it(`${type}: плиток не больше ${MAX_HOME_TILES}, лист не заменяет прямую ссылку`, () => {
      const tiles = homeTiles(type);
      expect(tiles.length).toBeLessThanOrEqual(MAX_HOME_TILES);
      for (const tile of tiles) expect(Boolean(tile.href) !== Boolean(tile.sheet), `${type}/${tile.id}`).toBe(true);
    });
  }

  it('у цеха «Возврат» — лист «На склад / Поставщику», у склада — прямая ссылка поставщику', () => {
    expect(homePathOf('cex', '/l/ship?kind=return')).toMatchObject({ tileId: 'return', inSheet: true });
    expect(homePathOf('cex', '/l/supplier-return')).toMatchObject({ tileId: 'return', inSheet: true });
    expect(homePathOf('warehouse', '/l/supplier-return')).toEqual({ tileId: 'return', inSheet: false });
  });

  it('«Приёмка» у любой точки — лист «Ждут приёмки / Без заказа»', () => {
    for (const type of TYPES) expect(homePathOf(type, '/l/receive/unplanned')).toMatchObject({ tileId: 'receive', inSheet: true });
  });
});
