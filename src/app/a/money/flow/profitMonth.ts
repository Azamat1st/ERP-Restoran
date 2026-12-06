import { defaultProfitMonth, isMonth } from '@/domain/money/founders';
import { localDateIn } from '@/domain/platform';

/** Месяц прибыли по умолчанию на экране — то же правило, что у `createFounderPayout` (прошлый месяц в поясе бизнеса). */
export const profitMonthNow = (now: Date, timeZone: string): string => defaultProfitMonth(localDateIn(now, timeZone));

/** Месяц из адреса, если он `YYYY-MM`; иначе — прошлый. */
export const pickProfitMonth = (raw: string | null, now: Date, timeZone: string): string => (raw && isMonth(raw) ? raw : profitMonthNow(now, timeZone));
