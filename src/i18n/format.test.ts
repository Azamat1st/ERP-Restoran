import { describe, expect, it } from 'vitest';
import { formatDateTime, formatMoney, formatQty } from './format';

// Intl ставит неразрывные пробелы в разрядах; сравниваем с обычными.
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('показ денег, количеств и времени (§3, §13)', () => {
  it('formatMoney: ноль без знака — −0 из суммы float8 не рисуется «-0 ₽»; минус у настоящих долгов остаётся', () => {
    expect(plain(formatMoney(-0, { locale: 'ru', symbol: '₽' }))).toBe('0 ₽');
    expect(plain(formatMoney(-0, { locale: 'uz', symbol: 'soʻm' }))).toBe('0 soʻm');
    expect(plain(formatMoney(-1, { locale: 'ru', symbol: '₽' }))).toMatch(/^-0,01 ₽$/);
  });

  it('formatMoney: разделитель тысяч и символ; копейки — только если не нули', () => {
    expect(plain(formatMoney(4_444_399, { locale: 'ru', symbol: '₽' }))).toBe('44 443,99 ₽');
    expect(plain(formatMoney(4_444_300, { locale: 'ru', symbol: '₽' }))).toBe('44 443 ₽');
    expect(plain(formatMoney(5, { locale: 'ru', symbol: '₽' }))).toBe('0,05 ₽');
    expect(plain(formatMoney(4_444_399, { locale: 'uz', symbol: '₽' }))).toBe('44 443,99 ₽');
  });

  it('formatDateTime в Asia/Tashkent (UTC+5): журнал с секундами, экраны без; граница дня', () => {
    expect(formatDateTime('2026-12-04T06:40:27Z', { locale: 'ru', timeZone: 'Asia/Tashkent', withSeconds: true })).toBe('04.12.2026 11:40:27');
    expect(formatDateTime(new Date('2026-12-04T06:40:27Z'), { locale: 'uz', timeZone: 'Asia/Tashkent' })).toBe('04.12 11:40');
    expect(formatDateTime('2026-12-04T19:30:00Z', { locale: 'ru', timeZone: 'Asia/Tashkent' })).toBe('05.12 00:30');
  });

  it('formatQty: до 3 знаков после запятой', () => {
    expect(plain(formatQty(41.5, 'ru'))).toBe('41,5');
    expect(plain(formatQty(1234.5678, 'ru'))).toBe('1 234,568');
  });
});
