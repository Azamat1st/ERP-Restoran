import { describe, expect, it } from 'vitest';
import { moneyToInput, parseDecimal, parseMoney } from './numbers';

describe('ввод чисел и денег (§3)', () => {
  it('parseDecimal: «41,5» и «41.5», пробелы по краям и в разрядах; минус и мусор — null', () => {
    expect(parseDecimal('41,5')).toBe(41.5);
    expect(parseDecimal('41.5')).toBe(41.5);
    expect(parseDecimal(' 1 234,25 ')).toBe(1234.25);
    expect(parseDecimal('-3')).toBeNull();
    expect(parseDecimal('1,2,3')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });

  it('parseMoney: рубли → копейки, округление половиной вверх, без ошибок float', () => {
    expect(parseMoney('10,005')).toBe(1001);
    expect(parseMoney('10,004')).toBe(1000);
    expect(parseMoney('1.005')).toBe(101);
    expect(parseMoney('0,5')).toBe(50);
    expect(parseMoney('44 443,99')).toBe(4_444_399);
    expect(parseMoney('7')).toBe(700);
    expect(parseMoney('-1')).toBeNull();
  });

  it('moneyToInput: копейки → текст поля, без лишних нулей', () => {
    expect(moneyToInput(123_450)).toBe('1234,5');
    expect(moneyToInput(100)).toBe('1');
    expect(moneyToInput(5)).toBe('0,05');
  });
});
