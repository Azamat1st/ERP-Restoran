// payroll: типы и списки модуля «Зарплатный проект». Только типы и константы: файл безопасно импортировать из браузера.
import type { Id, LocalDate } from '@/domain/platform/types';

export const EMPLOYMENT_KINDS = ['official', 'unofficial'] as const;
export type EmploymentKind = (typeof EMPLOYMENT_KINDS)[number];

/** Карточка: pending → active → dismissed → (settled) archived; returned / rejected — от заявки на приём. */
export const EMPLOYEE_STATUSES = ['pending', 'active', 'dismissed', 'settled', 'archived', 'returned', 'rejected'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const RATE_KINDS = ['monthly', 'day', 'shift', 'hour', 'piece', 'percent'] as const;
export type RateKind = (typeof RATE_KINDS)[number];
/** База процентной ставки: выручка точки, своих смен или ИП (по отчётам «Проверен / Закрыт»). */
export const PERCENT_BASES = ['location_revenue', 'own_shifts', 'legal_entity'] as const;
export type PercentBase = (typeof PERCENT_BASES)[number];

export const REQUEST_KINDS = ['hire', 'rate', 'transfer', 'conditions'] as const;
export type EmployeeRequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_STATUSES_PAYROLL = ['submitted', 'checked', 'approved', 'returned', 'rejected'] as const;
export type EmployeeRequestStatus = (typeof REQUEST_STATUSES_PAYROLL)[number];
export const REQUEST_DECISIONS = ['check', 'approve', 'return', 'reject'] as const;
export type RequestDecision = (typeof REQUEST_DECISIONS)[number];

/** Виды долга сотрудника (M-76). Положительные растят долг, `offset` и `write_off` гасят его. */
export const DEBT_KINDS = ['shortage', 'broken_dishes', 'loan', 'overpayment', 'meal_uniform', 'goods_fault', 'to_collect', 'offset', 'write_off'] as const;
export type DebtKind = (typeof DEBT_KINDS)[number];
export const DEBT_REDUCING_KINDS: readonly DebtKind[] = ['offset', 'write_off'];

/** Что видит роль из зарплаты сотрудника (M.3.8): full — всё; official — официальные сотрудники своих ИП без «на руки»; to_pay — только свой пункт без ставок. */
export type PayrollView = 'full' | 'official' | 'to_pay';

export const DEAD_SOUL_REASONS = ['phone', 'card', 'passport', 'no_shifts'] as const;
export type DeadSoulReason = (typeof DEAD_SOUL_REASONS)[number];

/** Ключ области табеля у сотрудников без точки («Офис»). */
export const OFFICE_SCOPE_KEY = 'office';
export type TimesheetScopeKey = typeof OFFICE_SCOPE_KEY | Id;

export type RateInfo = {
  id: Id; kind: RateKind; amount: number | null; percent: number | null; percentBase: PercentBase | null; normDays: number | null;
  effectiveFrom: LocalDate;
};

/** Карточка сотрудника после проекции по `payrollView`: ставки только у `full`. */
export type EmployeeCard = {
  id: Id; fullName: string; phone: string | null; position: string; employment: EmploymentKind; status: EmployeeStatus;
  locationId: Id | null; employerLegalEntityId: Id | null; citizenship: string | null; workBasis: string | null; conditions: string | null;
  hireDate: LocalDate | null; userId: Id | null; workerId: Id | null; isMixedRate?: boolean;
  /** `null` у ролей без права (управляющий, бухгалтер по ИП). */
  currentRate: RateInfo | null; view: PayrollView;
};

/** Состояние дня табеля точки для «Что осталось заполнить» (касса, таск 08). */
export type TimesheetDayState = { status: 'not_required' | 'empty' | 'partial' | 'filled'; total: number; marked: number; monthClosed: boolean };
