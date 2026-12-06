// Типы смены и отчёта дня (M.3.2, cash). Только типы и константы: файл безопасно импортировать из браузерного кода.
import type { Id, LocalDate, Money } from '@/domain/platform/types';

export const SHIFT_KINDS = ['day', 'night', 'single'] as const;
export type ShiftKind = (typeof SHIFT_KINDS)[number];

/** Режим ввода смены (R17): `full` — полная смена, `day_total` — итог дня двумя суммами (Маркет без ККТ). Пишется в смену и не меняется. */
export const ENTRY_MODES = ['full', 'day_total'] as const;
export type EntryMode = (typeof ENTRY_MODES)[number];
/** Суммы итога дня по строкам действующей ревизии: наличные, карта и карта по терминалам. */
export type DayTotal = { cash: Money; card: Money; byTerminal: { terminalId: Id; amount: Money }[] };

/** Движения кассы (M-16): ни одно не расход. «Аренда (доход)» в кассе недоступна — её здесь нет. */
export const CASH_MOVE_KINDS = [
  'encashment', 'accountable_out', 'accountable_return', 'to_founder', 'from_founder', 'change_out', 'change_in', 'other_income',
] as const;
export type CashMoveKind = (typeof CASH_MOVE_KINDS)[number];
/** Куда движется касса: `out` — выдача (ожидаемый остаток падает), `in` — внесение. */
export const CASH_MOVE_DIRECTION: Readonly<Record<CashMoveKind, 'in' | 'out'>> = {
  encashment: 'out', accountable_out: 'out', accountable_return: 'in', to_founder: 'out', from_founder: 'in',
  change_out: 'out', change_in: 'in', other_income: 'in',
};

/** Причины нерабочей смены (M-20): список, не свободный текст. */
export const NOT_WORKED_REASONS = ['day_off', 'repair', 'holiday', 'no_staff', 'other'] as const;
export type NotWorkedReason = (typeof NOT_WORKED_REASONS)[number];

export const SHIFT_STATUSES = ['open', 'submitted', 'not_worked'] as const;
export const REPORT_STATUSES = ['draft', 'submitted', 'checked', 'closed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** Строка формы смены: то же лежит в черновике и уходит в `submitShift`. */
export type ShiftLineInput =
  | { kind: 'revenue_cash'; registerId?: Id | null; amount: Money; zNumber?: number | null; checks?: number | null; cumulativeTotal?: Money | null; photoFileId?: Id | null }
  | { kind: 'revenue_card'; terminalId: Id; amount: Money }
  | { kind: 'revenue_delivery'; aggregatorId: Id; amount: Money }
  | { kind: 'refund'; method: 'cash' | 'card'; terminalId?: Id | null; amount: Money; reason: string }
  | { kind: 'discount'; amount: Money; reason: string }
  | { kind: 'expense'; articleId: Id; payee: string; amount: Money; paidBy: 'cash' | 'debt'; supplierId?: Id | null; photoFileId?: Id | null }
  | { kind: 'advance'; employeeId: Id; month: string; amount: Money; acknowledged?: boolean }
  | { kind: 'cash_move'; moveKind: CashMoveKind; amount: Money; comment?: string | null; incomeArticleId?: Id | null };

/** Пробел формы («Что осталось заполнить»): `field` ведёт к полю, `ref` — id ККТ, терминала, агрегатора или вид смены. */
export type ShiftGap = { key: string; field: 'opened' | 'z' | 'card' | 'delivery' | 'closing' | 'signer' | 'timesheet' | 'shift'; ref?: string };

export type DayKey = { locationId: Id; businessDate: LocalDate };
