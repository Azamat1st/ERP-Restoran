import { describe, expect, it } from 'vitest';
import { parseQty, toBaseQty, type Product } from './index';

describe('parseQty (§3): запятая и точка, пробелы, границы', () => {
  it.each([
    ['41,5', 'kg', 41.5], ['41.5', 'kg', 41.5], ['  41,5 ', 'l', 41.5], ['2', 'pcs', 2], ['1,234', 'kg', 1.234], ['1000000', 'kg', 1_000_000], ['0,001', 'l', 0.001],
  ] as const)('«%s» %s → %s', (text, unit, value) => {
    expect(parseQty(text, unit)).toEqual({ ok: true, value });
  });

  it.each([
    ['-1', 'kg', 'errors.field.negative'], ['0', 'kg', 'errors.field.zero'], ['0,000', 'l', 'errors.field.zero'],
    ['1000001', 'kg', 'errors.field.tooLarge'], ['2,5', 'pcs', 'errors.field.integer'], ['1,2345', 'kg', 'catalog.qty.decimals'],
    ['abc', 'kg', 'errors.field.number'], ['1,2,3', 'kg', 'errors.field.number'], ['', 'kg', 'errors.field.required'], ['   ', 'pcs', 'errors.field.required'],
  ] as const)('«%s» %s → отказ %s', (text, unit, messageKey) => {
    expect(parseQty(text, unit)).toEqual({ ok: false, messageKey });
  });
});

describe('toBaseQty: упаковки в базовую единицу', () => {
  const product = (over: Partial<Product>): Product => ({
    id: 'p', name: 'x', group: null, baseUnit: 'kg', packUnits: [], isMeat: false, hasPieces: false, supplyLocationId: null, isActive: true, needsReview: false, ...over,
  });
  const rice = product({ packUnits: [{ name: 'мешок', factor: 25 }] });
  const water = product({ baseUnit: 'pcs', packUnits: [{ name: 'упаковка', factor: 6 }] });
  const sauce = product({ baseUnit: 'l', packUnits: [{ name: 'бутылка', factor: 0.1 }] });

  it('«2 мешка» риса = 50 кг; без единицы и в базовой — как есть; упаковка воды = 6 шт', () => {
    expect(toBaseQty(rice, { qty: 2, unit: 'мешок' })).toBe(50);
    expect(toBaseQty(rice, { qty: 2.5, unit: null })).toBe(2.5);
    expect(toBaseQty(rice, { qty: 3, unit: 'kg' })).toBe(3);
    expect(toBaseQty(water, { qty: 2, unit: 'упаковка' })).toBe(12);
  });

  it('результат округлён до 3 знаков: 3 бутылки по 0,1 л = 0,3 л', () => {
    expect(toBaseQty(sauce, { qty: 3, unit: 'бутылка' })).toBe(0.3);
  });

  it('неизвестная единица — ошибка вызывающего', () => {
    expect(() => toBaseQty(rice, { qty: 1, unit: 'ящик' })).toThrow();
  });
});
