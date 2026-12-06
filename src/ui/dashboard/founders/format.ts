import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';

/** Деньги экрана учредителей: копейки наружу не выходят, валюта — символ из настроек. */
export const moneyFormatter = (locale: Locale, symbol: string) => (kopecks: number) => formatMoney(kopecks, { locale, symbol });
/** Процент с одним знаком; знак «+» у роста. */
export const signedPct = (pct: number) => `${pct > 0 ? '+' : ''}${pct}`;
/** `2026-12-04` → `04.12`. */
export const dayMonth = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
