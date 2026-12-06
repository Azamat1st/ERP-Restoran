import type { Locale } from '@/domain/platform/types';

/** «декабрь 2026 г.» по месяцу `YYYY-MM`: месяц — календарный ключ, пояс не нужен. */
export function monthLabel(month: string, locale: Locale): string {
  const [year, mon] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === 'uz' ? 'uz-Latn' : 'ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, mon - 1, 1)));
}
