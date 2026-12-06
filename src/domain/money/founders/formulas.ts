// Формулы экрана учредителей (M.3.5, M-64): разница 50/50 и «можно забрать без нехватки». Чистые функции, деньги — копейки.
import type { Id, Money } from '@/domain/platform/types';

export type FounderTotal = { userId: Id; name: string; total: Money };
export type FounderSplit = { total: Money; diff: Money; behindUserId: Id | null; rows: FounderTotal[] };

/**
 * Разница 50/50: учредителям выплачивают поровну, поэтому смотрим на разрыв между получившим больше и меньше всех.
 * Отстающий — тот, кому выплатили меньше; при равенстве `behindUserId` пуст.
 */
export function splitOf(rows: FounderTotal[]): FounderSplit {
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  if (rows.length === 0) return { total: 0, diff: 0, behindUserId: null, rows };
  const sorted = [...rows].sort((a, b) => a.total - b.total);
  const diff = sorted[sorted.length - 1].total - sorted[0].total;
  return { total, diff, behindUserId: diff > 0 ? sorted[0].userId : null, rows };
}

export type TakeableInput = { mainCash: Money; managers: Money; accounts: Money; calendar: Money; reserve: Money };
export type Takeable = TakeableInput & { available: Money; canTake: Money; shortfall: Money };

/** Можно забрать = главная касса + у менеджеров + счета − календарь 14 дней − неснижаемый остаток; меньше нуля — нехватка. */
export function takeableOf(input: TakeableInput): Takeable {
  const available = input.mainCash + input.managers + input.accounts - input.calendar - input.reserve;
  return { ...input, available, canTake: Math.max(0, available), shortfall: Math.max(0, -available) };
}
