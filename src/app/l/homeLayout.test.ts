import { describe, expect, it } from 'vitest';
import type { LocationType } from '@/domain/platform/types';
import { homePathOf, homeTiles, MAX_HOME_TILES, reachableFromHome, REQUEST_VIA_LIST } from './homeLayout';
import { operationsFor, POINT_OPERATIONS } from './operations';

const TYPES: LocationType[] = ['restaurant', 'market', 'warehouse', 'cex'];
// Действие роли над карточкой: у ресторана и Маркета — форма новой заявки, у цеха — «Выпуск», у склада — первая заявка очереди.
const ACTION: Record<LocationType, string[]> = { restaurant: ['/l/requests/new'], market: ['/l/requests/new'], warehouse: [], cex: ['/l/output'] };

describe('главная точки: каждая операция operationsFor достижима с главной', () => {
  for (const type of TYPES) {
    it(`${type}: плитка, пункт листа или действие роли`, () => {
      const reachable = reachableFromHome(type, ACTION[type]);
      const missing = operationsFor(type).map((o) => o.href).filter((href) => !reachable.has(href));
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

  it('Маркет: плитка остатка — лист; первым — прежнее «Получено за период», затем «Остатки» и «Ревизия» (Общее решение 13)', () => {
    const sheet = homeTiles('market').find((t) => t.id === 'stock')?.sheet;
    expect(sheet?.map((e) => [e.href, e.labelKey])).toEqual([
      ['/l/stock?view=received', 'movement.home.op.received'], ['/l/stock', 'movement.home.op.stock'],
      ['/l/inventory', 'movement.inventory.marketButton']]);
    expect(homeTiles('restaurant').find((t) => t.id === 'stock')).toMatchObject({ href: '/l/stock', labelKey: 'nav.myStock' });
  });

  it('отгрузка покупателю: у склада плитка «Отгрузка» — лист, первым прежняя отгрузка в точку; у Маркета «Покупателю» — после прежних', () => {
    expect(homeTiles('warehouse').find((t) => t.id === 'ship')?.sheet?.map((e) => [e.href, e.labelKey])).toEqual([
      ['/l/ship?kind=without_request', 'movement.home.op.shipWithout'], ['/l/sale', 'sales.op.sale']]);
    expect(homeTiles('market').find((t) => t.id === 'ship')?.sheet?.map((e) => e.href)).toEqual([
      '/l/ship?kind=return', '/l/ship?kind=without_request', '/l/sale']);
    expect(homeTiles('cex').find((t) => t.id === 'ship')).toMatchObject({ href: '/l/ship?kind=without_request' });
    expect(homeTiles('restaurant').find((t) => t.id === 'ship')?.sheet?.map((e) => e.href)).not.toContain('/l/sale');
  });

  it('цех по виду (когда экраны готовы): «Выдача» становится листом «Производство», первым пунктом — прежняя выдача', () => {
    const ALL = { includeNotReady: true };
    const sheetOf = (kind: 'meat' | 'production') => homeTiles('cex', kind, ALL).find((t) => t.id === 'produce')?.sheet?.map((e) => e.href);
    expect(sheetOf('meat')).toEqual(['/l/issue', '/l/output', '/l/cutting']);
    expect(sheetOf('production')).toEqual(['/l/issue', '/l/output', '/l/production']);
    for (const kind of ['meat', 'production'] as const) {
      const reachable = reachableFromHome('cex', ACTION.cex, kind, ALL);
      const ops = operationsFor('cex', kind, ALL).map((o) => o.href);
      expect(ops.filter((href) => href !== REQUEST_VIA_LIST && !reachable.has(href)), kind).toEqual([]);
      expect(homeTiles('cex', kind, ALL).length).toBeLessThanOrEqual(MAX_HOME_TILES);
    }
    expect(operationsFor('cex', 'meat', ALL).map((o) => o.href)).not.toContain('/l/production');
    expect(operationsFor('cex', 'production', ALL).map((o) => o.href)).not.toContain('/l/cutting');
    expect(homePathOf('cex', '/l/issue', 'meat', ALL)).toMatchObject({ tileId: 'produce', inSheet: true });
  });

  it('производственный цех: «Выдача» — первый пункт листа «Производство», рядом «Выпуск по рецепту»; цех без вида — по-прежнему', () => {
    expect(operationsFor('cex', 'production').map((o) => o.href)).toContain('/l/production');
    expect(homePathOf('cex', '/l/issue', 'production')).toMatchObject({ tileId: 'produce', inSheet: true });
    expect(homeTiles('cex', 'production').find((t) => t.id === 'produce')?.sheet?.map((e) => e.href)).toEqual(['/l/issue', '/l/output', '/l/production']);
    expect(operationsFor('cex', null).map((o) => o.href)).toEqual(POINT_OPERATIONS.cex.filter((o) => !o.cexKind).map((o) => o.href));
    expect(homePathOf('cex', '/l/issue', null)).toEqual({ tileId: 'issue', inSheet: false });
    expect(operationsFor('warehouse', 'meat', { includeNotReady: true })).toEqual(POINT_OPERATIONS.warehouse);
  });

  it('разделка готова: у мясного цеха лист «Производство» — первой прежняя выдача, затем выпуск и разделка', () => {
    expect(operationsFor('cex', 'meat').map((o) => o.href)).toContain('/l/cutting');
    expect(homePathOf('cex', '/l/issue', 'meat')).toMatchObject({ tileId: 'produce', inSheet: true });
    expect(homeTiles('cex', 'meat').find((t) => t.id === 'produce')?.sheet?.map((e) => e.href)).toEqual(['/l/issue', '/l/output', '/l/cutting']);
  });

  it('«Приёмка» у любой точки — лист «Ждут приёмки / Без заказа»', () => {
    for (const type of TYPES) expect(homePathOf(type, '/l/receive/unplanned')).toMatchObject({ tileId: 'receive', inSheet: true });
  });
});
