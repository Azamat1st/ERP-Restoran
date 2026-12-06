// Подпись ссылки «N закупок» у выдачи (ревью таска 11): одна функция для отчёта `advances` и экрана `/p/advance`.
import type { Locale } from '@/domain/platform/types';

/** Перевод по полному ключу без подстановок: шаблон словаря как есть. */
export type RawTranslate = (key: string) => string;

/** «1 закупка», «3 закупки», «5 закупок» — форма по правилам языка читателя. */
export function purchasesCountText(t: RawTranslate, locale: Locale, count: number): string {
  return t(`advances.ui.purchasesCount.${new Intl.PluralRules(locale).select(count)}`).replace('{count}', String(count));
}
