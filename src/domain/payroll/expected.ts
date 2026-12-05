// Ожидаемая зарплата для проверки аванса 50% (M.3.5): оклад — ставка месяца; остальные виды — начислено за прошлый месяц по табелю;
// истории нет — null (проверка не делается). Процентные ставки без базы выручки истории не дают — тоже null.
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { monthEnd, previousMonth, rateAt } from './shared';
import { monthTotals } from './timesheet';

const HOURS_SCALE = 100;

export async function expectedSalary(tx: Tx, args: { employeeId: Id; month: string }): Promise<number | null> {
  const rate = await rateAt(tx, args.employeeId, monthEnd(args.month));
  if (!rate || rate.amount === null) return null;
  if (rate.kind === 'monthly') return rate.amount;
  if (rate.kind === 'percent') return null;
  const prev = previousMonth(args.month);
  const prevRate = (await rateAt(tx, args.employeeId, monthEnd(prev))) ?? rate;
  if (prevRate.amount === null || prevRate.kind === 'percent' || prevRate.kind === 'monthly') return null;
  const totals = await monthTotals(tx, args.employeeId, prev);
  if (totals.days === 0 && totals.shifts === 0 && totals.pieces === 0) return null;
  switch (prevRate.kind) {
    case 'day': return prevRate.amount * totals.days;
    case 'shift': return prevRate.amount * totals.shifts;
    case 'hour': return Math.round((prevRate.amount * Math.round(totals.hours * HOURS_SCALE)) / HOURS_SCALE);
    default: return prevRate.amount * totals.pieces;
  }
}
