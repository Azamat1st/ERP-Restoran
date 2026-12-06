// Типы денежного ядра (M.3.2–M.3.4). Только типы и константы: файл безопасно импортировать из браузерного кода.
import type { Id, LocalDate, Money } from '@/domain/platform/types';

/** Места денег (M.3.2). Касса точки, деньги менеджера, главная касса, подотчёт, счёт и три вида «в пути». */
export const MONEY_PLACE_KINDS = [
  'point_till', 'manager_cash', 'main_cash', 'advance', 'bank_account',
  'transit_terminal', 'transit_aggregator', 'transit_encashment',
] as const;
export type MoneyPlaceKind = (typeof MONEY_PLACE_KINDS)[number];

/** Откуда взялось место: точка, человек, счёт / терминал / агрегатор (справочники денег — таск 06, без внешнего ключа). */
export type PlaceRef = { kind: MoneyPlaceKind; locationId?: Id | null; userId?: Id | null; refId?: Id | null; legalEntityId?: Id | null };

/** Виды денежных документов = серии номеров `MONEY_NUMBER_SERIES`. */
export const MONEY_DOC_TYPES = [
  'cash_pickup', 'cash_handover', 'main_cash_issue', 'main_cash_recount', 'advance_issue', 'advance_return',
  'founder_payout', 'cash_audit', 'manager_expense', 'opening_balance', 'money_correction',
] as const;
export type MoneyDocType = (typeof MONEY_DOC_TYPES)[number];

/** Статусы денежного документа (M.3.4): передача и выдача из кассы. */
export const MONEY_DOC_STATUSES = ['draft', 'awaiting_counterparty', 'awaiting_approval', 'approved', 'done', 'rejected', 'cancelled'] as const;
export type MoneyDocStatus = (typeof MONEY_DOC_STATUSES)[number];

/** Виды движения денег (M.3.3). Знак, места, ДДС и ОПиУ каждого — в `MONEY_FLOW_RULE`. */
export const MONEY_FLOWS = [
  'revenue_cash', 'revenue_card', 'revenue_delivery', 'refund', 'commission', 'expense', 'other_income', 'cash_surplus',
  'shortage_pending', 'shortage_write_off', 'transfer', 'advance_issue', 'advance_return', 'goods_payment', 'debt_payment',
  'salary_advance', 'salary_payout', 'founder_payout', 'founder_deposit', 'tax_payroll', 'tax_other', 'bank_fee',
  'salom_payment', 'opening', 'correction',
] as const;
export type MoneyFlow = (typeof MONEY_FLOWS)[number];

/** Разделы ДДС. `null` у вида — внутреннее движение, в итог не входит. */
export const DDS_SECTIONS = [
  'receipts_sales', 'receipts_other', 'refunds', 'payments_expenses', 'payments_suppliers', 'payments_staff',
  'payments_founders', 'receipts_founders', 'payments_taxes', 'payments_bank_fees', 'opening', 'correction',
] as const;
export type DdsSection = (typeof DDS_SECTIONS)[number];

/** Разделы ОПиУ. Значение строки = `sign * amount_delta`: выручка и прочий доход растут с плюсом, расход — с минусом. */
export const PNL_SECTIONS = ['revenue', 'expense', 'other_income'] as const;
export type PnlSection = (typeof PNL_SECTIONS)[number];

// `stock_month` — закрытый месяц по товару (третий круг): проверяет ledger (`ledger/stockMonth.ts`), а не `checkPeriods`
export const MONEY_PERIOD_KINDS = ['day', 'bank_week', 'timesheet_month', 'payroll_month', 'stock_month'] as const;
export type MoneyPeriodKind = (typeof MONEY_PERIOD_KINDS)[number];

export const MONEY_SOURCE_KINDS = ['doc', 'shift', 'bank_line', 'payout'] as const;
export type MoneySourceKind = (typeof MONEY_SOURCE_KINDS)[number];
export type MoneySource = { kind: MoneySourceKind; id: Id };

/** Строка движения: `placeId` пуст только у вида без места (`shortage_write_off`). */
export type MoneyLine = {
  placeId: Id | null; amountDelta: Money; flow: MoneyFlow; articleId?: Id | null; locationId?: Id | null;
  legalEntityId?: Id | null; employeeId?: Id | null; payrollMonth?: string | null; supplierId?: Id | null; businessDate?: LocalDate | null;
};

/** Шаги утверждения (M.3.4): проверил → утвердил → второй утвердил. */
export const APPROVAL_STEPS = ['check', 'approve', 'second_approve'] as const;
export type ApprovalStep = (typeof APPROVAL_STEPS)[number];
export const APPROVAL_DECISIONS = ['approved', 'rejected'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** Что утверждается. Новое значение добавляет владелец вместе с командой, которая его использует. */
export const APPROVAL_SUBJECTS = [
  'main_cash_issue', 'advance_issue', 'payment_request', 'founder_payout', 'payroll_adjustment', 'employee_request',
  'payroll_sheet', 'dismissal', 'cash_shortage', 'transfer_shortage', 'closed_period_edit',
] as const;
export type ApprovalSubject = (typeof APPROVAL_SUBJECTS)[number];

export type ApprovalState = {
  /** Шаги, которые нужны (по сумме и порогу), по порядку. */
  plan: readonly ApprovalStep[];
  done: readonly ApprovalStep[];
  rejected: boolean;
  /** Все шаги пройдены. */
  complete: boolean;
  /** Следующий шаг или null, если закончено или отказано. */
  next: ApprovalStep | null;
  /** Автор предложения; он не делает шагов своего утверждения. */
  authorUserId: Id;
  /** Хотя бы один шаг сделан учредителем за пустующую роль гл. бухгалтера («проверка: роль не занята»). */
  roleVacant: boolean;
};
