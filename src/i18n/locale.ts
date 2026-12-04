import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/domain/platform/types';

/** Cookie языка: до входа — выбор на экране входа; после входа и смены в профиле его выставляет identity. */
export const LOCALE_COOKIE = 'locale';
export const LOCALE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** Локаль Intl для чисел и дат (§13). */
export const INTL_LOCALE: Record<Locale, string> = { ru: 'ru-RU', uz: 'uz-Latn-UZ' };

export function resolveLocale(value: string | null | undefined): Locale {
  return (LOCALES as readonly string[]).includes(value ?? '') ? (value as Locale) : DEFAULT_LOCALE;
}
