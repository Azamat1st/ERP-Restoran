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

/**
 * Делёж прибыли по долям (R51): метод наибольшего остатка — сумма долей равна прибыли до копейки; убыток даёт отрицательные доли.
 * `weights` — доли в любых целых единицах (базисные пункты или поровну по 1); результат — в том же порядке.
 */
export function splitProfit(profit: Money, weights: readonly number[]): Money[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (weights.length === 0 || total <= 0) return weights.map(() => 0);
  const sign = profit < 0 ? -1n : 1n;
  const abs = BigInt(Math.abs(profit));
  const parts = weights.map((w, i) => ({ i, whole: (abs * BigInt(w)) / BigInt(total), rest: (abs * BigInt(w)) % BigInt(total) }));
  let left = abs - parts.reduce((sum, p) => sum + p.whole, 0n);
  const byRest = [...parts].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (const p of byRest) {
    if (left === 0n) break;
    p.whole += 1n;
    left -= 1n;
  }
  return parts.map((p) => Number(p.whole * sign));
}
