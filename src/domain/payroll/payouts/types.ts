// payroll/payouts: типы и списки выплат, зарплатного аванса и увольнения. Только типы и константы: файл безопасно импортировать из браузера.
import type { Id } from '@/domain/platform/types';
import type { AdjustmentKind } from '../sheet/types';

/** Причина увольнения — код, подпись берёт словарь `payroll.dismiss.reason.<код>`. */
export const DISMISS_REASONS = ['own_wish', 'agreement', 'discipline', 'dead_soul', 'other'] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];

/** Решение по долгу при увольнении: удержать из окончательного расчёта (зачёт ведомости) / простить (списать) / оставить к взысканию. */
export const DEBT_DECISIONS = ['deduct', 'forgive', 'leave'] as const;
export type DebtDecision = (typeof DEBT_DECISIONS)[number];

/** Строки окончательного расчёта официальному сотруднику (M-84). */
export const FINAL_PAY_KINDS = ['vacation_comp', 'vacation_pay', 'sick_pay'] as const satisfies readonly AdjustmentKind[];
export type FinalPayKind = (typeof FINAL_PAY_KINDS)[number];
export type FinalPayLine = { kind: FinalPayKind; amount: number; reason: string };

export const PAYOUT_SOURCES = ['main_cash', 'bank'] as const;
export type PayoutSource = (typeof PAYOUT_SOURCES)[number];

export type PayoutRow = {
  id: Id; createdAt: Date; employeeId: Id; fullName: string; month: string; channel: 'cash' | 'card'; source: PayoutSource; legalEntityId: Id | null;
  amount: number; status: 'active' | 'cancelled'; cancelReason: string | null; signatureReceivedAt: Date | null; docNumber: number | null;
};
