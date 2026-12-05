import { describe, expect, it } from 'vitest';
import { matchesSearch, normalizeSearch } from './search';

describe('поиск мест и разделов (U-12)', () => {
  it('«вар» находит «Варшавское Шоссе», «долг» — «Долги поставщикам»', () => {
    expect(matchesSearch('вар', 'Варшавское Шоссе')).toBe(true);
    expect(matchesSearch('долг', 'Долги поставщикам')).toBe(true);
    expect(matchesSearch('вар', 'Ресторан 1')).toBe(false);
  });

  it('регистр, «ё» и пробелы не мешают; слова можно переставлять', () => {
    expect(matchesSearch('  ШОС  вар ', 'Варшавское Шоссе')).toBe(true);
    expect(matchesSearch('елка', 'Ёлка')).toBe(true);
  });

  it('узбекские апострофы равны: oʻ, o’ и o\' — одна буква', () => {
    expect(normalizeSearch('Oʻzbekiston')).toBe(normalizeSearch("O'zbekiston"));
    expect(matchesSearch('o’zb', 'Oʻzbekiston oshxonasi')).toBe(true);
  });

  it('пустой запрос находит всё', () => {
    expect(matchesSearch('   ', 'Что угодно')).toBe(true);
  });
});
