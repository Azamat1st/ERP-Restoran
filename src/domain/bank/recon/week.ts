// Неделя банка: понедельник – воскресенье по дате бизнеса (M-61). Чистые функции, без базы.
import { addDays } from '@/domain/cash/dates';

const WEEK_DAYS = 7;
export const isWeekStart = (iso: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(iso) && new Date(`${iso}T00:00:00Z`).getUTCDay() === 1;
export const weekEndOf = (weekStart: string): string => addDays(weekStart, WEEK_DAYS - 1);
/** Понедельник недели, в которую попадает дата. */
export function weekStartOf(date: string): string {
  const sinceMonday = (new Date(`${date}T00:00:00Z`).getUTCDay() + WEEK_DAYS - 1) % WEEK_DAYS;
  return addDays(date, -sinceMonday);
}
