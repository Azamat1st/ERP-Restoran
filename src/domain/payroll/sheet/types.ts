// payroll/sheet: типы и списки ведомости. Только типы и константы: файл безопасно импортировать из браузера.
import type { Id } from '@/domain/platform/types';
import type { EmploymentKind, PayrollView } from '../types';

/** Черновик → Проверено (гл. бухгалтер) → Утверждено (учредитель) → Выплачено → Закрыт (M-78). */
export const SHEET_STATUSES = ['draft', 'checked', 'approved', 'paid', 'closed'] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];

/** Премия, доплата, штраф, удержание, отпускные, больничные, компенсация, правка (M-75). */
export const ADJUSTMENT_KINDS = ['bonus', 'extra', 'fine', 'deduction', 'vacation_comp', 'vacation_pay', 'sick_pay', 'correction'] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];
/** Штраф и удержание уменьшают начисленное; `correction` несёт знак в самой сумме. */
export const NEGATIVE_ADJUSTMENT_KINDS: readonly AdjustmentKind[] = ['fine', 'deduction'];
/** Виды, которые предлагает управляющий (правка и отпускные — только бухгалтерия). */
export const MANAGER_ADJUSTMENT_KINDS: readonly AdjustmentKind[] = ['bonus', 'extra', 'fine', 'deduction'];

export const ADJUSTMENT_STATUSES = ['active', 'pending', 'rejected'] as const;
export type AdjustmentStatus = (typeof ADJUSTMENT_STATUSES)[number];

export const PAYOUT_CHANNELS = ['cash', 'card'] as const;
export type PayoutChannel = (typeof PAYOUT_CHANNELS)[number];

/** Ключ области ведомости: точка или «Офис». */
export const SHEET_OFFICE = 'office';

/** Фильтры доски (M-77). */
export const SHEET_FILTERS = ['to_pay', 'has_debt', 'no_accrual', 'awaiting_official'] as const;
export type SheetFilter = (typeof SHEET_FILTERS)[number];

export type AdjustmentLine = { id: Id; kind: AdjustmentKind; amount: number; reason: string };

/** Расчёт одной строки (всё в копейках). */
export type PayrollLine = {
  accrued: number; adjustmentsTotal: number; advances: number; paid: number; offset: number; toPay: number;
  debtStart: number; newDebts: number; carry: number; cashPart: number;
};

/** Ведомость строки до проекции: только домен; наружу — `SheetRow` под вид роли. */
export type FullSheetRow = PayrollLine & {
  employeeId: Id; fullName: string; position: string; locationId: Id | null; employment: EmploymentKind; employerLegalEntityId: Id | null;
  rateLabel: { kind: string; amount: number | null; percent: number | null } | null; isMixedRate: boolean;
  workedDays: number; normDays: number; shifts: number; hours: number; pieces: number;
  adjustments: AdjustmentLine[]; advancesCard: number; cardPlanned: number; cardPaid: number; cashPaid: number; incomplete: boolean;
};

type RowBase = { employeeId: Id; fullName: string; position: string; locationId: Id | null; workedDays: number; normDays: number };
export type FullSheetRowView = RowBase & { view: 'full'; employment: EmploymentKind; employerLegalEntityId: Id | null;
  rateLabel: FullSheetRow['rateLabel']; isMixedRate: boolean; shifts: number; hours: number; pieces: number; accrued: number; adjustments: AdjustmentLine[];
  advances: number; cardPlanned: number; cardPaid: number; cashPart: number; cashPaid: number; paid: number; debtStart: number; offset: number; carry: number;
  toPay: number; incomplete: boolean };
export type OfficialSheetRowView = RowBase & { view: 'official'; employerLegalEntityId: Id | null; cardPlanned: number; cardPaid: number; advancesCard: number };
export type ToPaySheetRowView = RowBase & { view: 'to_pay'; advances: number; debtStart: number; offset: number; carry: number; toPay: number };
export type SheetRow = FullSheetRowView | OfficialSheetRowView | ToPaySheetRowView;

/** Плитки: у каждого вида — свои; чего роль видеть не должна, ключа нет. */
export type SheetTiles =
  | { view: 'full'; accrued: number; advances: number; paid: number; remaining: number; carry: number; counted: number; total: number }
  | { view: 'official'; cardPlanned: number; cardPaid: number; advancesCard: number; total: number }
  | { view: 'to_pay'; advances: number; remaining: number; total: number };

export type SheetGroup = { locationId: Id | null; status: SheetStatus; revision: number; rows: SheetRow[]; tiles: SheetTiles };

export type SheetScreen = { month: string; view: PayrollView; groups: SheetGroup[]; tiles: SheetTiles; rows: SheetRow[] };
export type HomeTile = { month: string; remaining: number; carryOver: number };
