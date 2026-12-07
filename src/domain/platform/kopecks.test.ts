import { describe, expect, it } from 'vitest';
import { toKopecks } from './kopecks';

describe('toKopecks — текст в копейки', () => {
  it('запятая и точка, пробелы и неразрывный пробел между разрядами', () => {
    expect(['1234,56', '1 234.5', '1 200,50', '7', '0,05'].map(toKopecks)).toEqual([123_456, 123_450, 120_050, 700, 5]);
  });
  it('минус сохраняется', () => {
    expect(toKopecks('-5,10')).toBe(-510);
  });
  it('не число, три знака после запятой, пусто — null', () => {
    expect(['abc', '12,345', '', null, undefined, '1.2.3'].map(toKopecks)).toEqual([null, null, null, null, null, null]);
  });
  it('копеек больше Number.MAX_SAFE_INTEGER (9 007 199 254 740 991) — null: точность уже потеряна', () => {
    expect(toKopecks('90071992547409,91')).toBe(9_007_199_254_740_991);
    expect(['90071992547409,92', '-90071992547409,92', '100000000000000000000'].map(toKopecks)).toEqual([null, null, null]);
  });
});
