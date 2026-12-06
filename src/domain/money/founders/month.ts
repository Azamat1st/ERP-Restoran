// Месяц прибыли `YYYY-MM` (R51): одна схема и одно умолчание для долей, выплаты «За месяц» и вкладки «Прибыль».
import { z } from 'zod';
import { previousMonth } from '@/domain/platform/businessDay';
import type { LocalDate } from '@/domain/platform/types';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS_IN_YEAR = 12;

export const monthSchema = z.string().regex(MONTH_RE, 'founders.err.monthInvalid');
export const isMonth = (raw: string): boolean => MONTH_RE.test(raw);

/** Месяц после `YYYY-MM`. */
export function nextMonth(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return m === MONTHS_IN_YEAR ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`;
}

/** Месяц прибыли по умолчанию — прошлый месяц от «сегодня» в поясе бизнеса (`localDateIn` / `businessDateOf`). */
export const defaultProfitMonth = (today: LocalDate): string => previousMonth(today).from.slice(0, 7);

/** С какого месяца можно задать новые доли (R51): `wanted`, если он позже последнего оплаченного месяца, иначе месяц за оплаченным. */
export const openSharesMonth = (wanted: string, lastPaid: string | null): string => (lastPaid && wanted <= lastPaid ? nextMonth(lastPaid) : wanted);
