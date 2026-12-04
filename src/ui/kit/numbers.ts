import type { Money } from '@/domain/platform/types';

/** «41,5», «41.5», « 1 234,5 » → число; иначе null. Знак и лишние символы не принимаются. */
export function parseDecimal(text: string): number | null {
  const normalized = text.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized);
}

/** Рубли из ввода → копейки, округление до копейки половиной вверх (§3), без ошибок float. */
export function parseMoney(text: string): Money | null {
  const normalized = text.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const kopecks = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return kopecks + (Number(fraction[2] ?? '0') >= 5 ? 1 : 0);
}

/** Копейки → текст поля ввода в рублях: 123450 → «1234,5». */
export function moneyToInput(kopecks: Money): string {
  const whole = Math.trunc(kopecks / 100);
  const fraction = String(kopecks % 100).padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${whole},${fraction}` : String(whole);
}
