// Даты кадровых сроков: чистые функции над строками `YYYY-MM-DD` (пояс бизнеса уже применён вызывающим).
import type { LocalDate } from '@/domain/platform/types';

const MS_PER_DAY = 86_400_000;
const SATURDAY = 6;
const SUNDAY = 0;
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const toUtc = (d: LocalDate): number => Date.parse(`${d}T00:00:00Z`);
const fromUtc = (ms: number): LocalDate => new Date(ms).toISOString().slice(0, 10);

/** Настоящая календарная дата: `2026-02-31` не проходит. */
export const isCalendarDate = (d: string): boolean => DATE_PATTERN.test(d) && fromUtc(toUtc(d)) === d;

export const addDays = (d: LocalDate, days: number): LocalDate => fromUtc(toUtc(d) + days * MS_PER_DAY);

/** Рабочие дни — пн–пт, праздничного календаря нет (M-99). Отсчёт идёт от следующего дня после `from`. */
export function addWorkDays(from: LocalDate, count: number): LocalDate {
  let current = from;
  let left = count;
  while (left > 0) {
    current = addDays(current, 1);
    const weekday = new Date(toUtc(current)).getUTCDay();
    if (weekday !== SATURDAY && weekday !== SUNDAY) left -= 1;
  }
  return current;
}
