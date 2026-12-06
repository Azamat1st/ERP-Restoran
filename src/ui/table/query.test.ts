// «Сбросить» в листе фильтров (условие ревью таска 11): скрытый фильтр выдачи остаётся и в адресе, и в запросе к серверу.
import { describe, expect, it } from 'vitest';
import type { FilterDef } from '@/domain/reports/types';
import { filtersAfterReset, filtersToQuery } from './query';

describe('сброс фильтров', () => {
  it('оставляет скрытый фильтр advance, остальное возвращает к умолчаниям', () => {
    const defs: FilterDef[] = [
      { id: 'period', labelKey: 'reports.filter.period', type: 'period' },
      { id: 'search', labelKey: 'reports.filter.search', type: 'text' },
      { id: 'advance', labelKey: 'reports.filter.advance', type: 'text', hidden: true },
    ];
    const applied = { period: { from: '2026-12-01', to: '2026-12-07' }, search: 'рис', advance: 'a1b2' };
    const next = filtersAfterReset(defs, { period: null }, applied);
    expect(next).toEqual({ period: null, advance: 'a1b2' });
    const query = filtersToQuery(next);
    expect(query.get('advance')).toBe('a1b2');
    expect(query.get('search')).toBeNull();
    expect(query.get('period_from')).toBeNull();
  });
});
