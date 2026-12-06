// Расчёт строки ведомости (M.3.5, сверено с образцом): чистая функция без базы. Всё в копейках; округление — один раз на строку.
import type { RateKind } from '../types';
import { NEGATIVE_ADJUSTMENT_KINDS, type AdjustmentKind, type PayrollLine } from './types';

const PERCENT = 100;

/** Часть месяца по одной действующей ставке: смена ставки внутри месяца делит месяц по дате. */
export type RateSegment = {
  kind: RateKind; amount: number | null; percent: number | null; normDays: number;
  days: number; shifts: number; hours: number; pieces: number;
  /** База процентной ставки (выручка), копейки; для остальных видов не нужна. */
  revenue: number;
};

export type CalcInput = {
  segments: readonly RateSegment[];
  adjustments: readonly { kind: AdjustmentKind; amount: number }[];
  advances: number; paid: number; debtStart: number; newDebts: number;
  /** Официальный сотрудник: зачёт не больше `officialOffsetMaxPct` от начисленного. */
  isOfficial: boolean; officialOffsetMaxPct: number;
  /** «На карту» по файлу 1С — для колонки «наличными». */
  cardPlanned: number;
};

/** Знак корректировки: штраф и удержание вычитаются, правка несёт знак сама. */
export const signedAdjustment = (a: { kind: AdjustmentKind; amount: number }): number =>
  NEGATIVE_ADJUSTMENT_KINDS.includes(a.kind) ? -Math.abs(a.amount) : a.amount;

function baseOf(s: RateSegment): number {
  if (s.kind === 'percent') return s.percent === null ? 0 : (s.percent / PERCENT) * s.revenue;
  if (s.amount === null) return 0;
  switch (s.kind) {
    case 'monthly': return s.normDays > 0 ? (s.amount * s.days) / s.normDays : 0;
    case 'day': return s.amount * s.days;
    case 'shift': return s.amount * s.shifts;
    case 'hour': return s.amount * s.hours;
    default: return s.amount * s.pieces;
  }
}

/**
 * начислено = Σ баз + корректировки; зачтено = min(долг на начало, max(0, начислено − авансы − выплачено)), у официального — не больше
 * доли от начисленного; к выдаче = начислено − авансы − выплачено − зачтено; к переносу = долг на начало + новые долги − зачтено;
 * наличными = начислено − на карту − авансы − зачтено.
 */
export function calcPayrollLine(input: CalcInput): PayrollLine {
  const base = Math.round(input.segments.reduce((sum, s) => sum + baseOf(s), 0));
  const adjustmentsTotal = input.adjustments.reduce((sum, a) => sum + signedAdjustment(a), 0);
  const accrued = base + adjustmentsTotal;
  const room = Math.max(0, accrued - input.advances - input.paid);
  const cap = input.isOfficial ? Math.floor((Math.max(0, accrued) * input.officialOffsetMaxPct) / PERCENT) : Number.MAX_SAFE_INTEGER;
  const offset = Math.min(Math.max(0, input.debtStart), room, cap);
  return {
    accrued, adjustmentsTotal, advances: input.advances, paid: input.paid, offset,
    toPay: accrued - input.advances - input.paid - offset,
    debtStart: input.debtStart, newDebts: input.newDebts, carry: input.debtStart + input.newDebts - offset,
    cashPart: accrued - input.cardPlanned - input.advances - offset,
  };
}
