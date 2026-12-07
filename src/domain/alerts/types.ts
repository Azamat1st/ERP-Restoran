// Типы alerts («Границы» → alerts). Только типы и константы: безопасно для браузера.
import type { DocType, Id, IsoDateTime, Role } from '@/domain/platform/types';

export const ALERT_TYPES = ['receipt_discrepancy', 'price_growth', 'purchase_duplicate', 'receipt_total_mismatch',
  'not_received', 'transfer_without_request', 'unplanned_delivery', 'inventory_shortage',
  // второй круг, M.3.9: деньги и зарплата; регистрирует владелец причины в своём register.ts
  'cash_discrepancy', 'shift_gap', 'report_overdue', 'z_report_gap', 'cash_refund', 'manager_cash_held',
  'expense_duplicate', 'founder_payout', 'closed_period_edit', 'other_income_missing',
  'statement_missing', 'account_balance_mismatch', 'card_recon_mismatch', 'payment_without_request',
  'advance_overdue', 'prepayment_open', 'supplier_debt_overdue',
  'payroll_advance_over_limit', 'timesheet_not_closed', 'dead_soul', 'hr_document_due', 'mvd_notice_overdue',
  // третий круг: просрочка «Нужно к» заявки (R28) — регистрирует movement
  'request_overdue',
  // третий круг: отход разделки сверх нормы (R06) — регистрирует production
  'cutting_over_waste'] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertStatus = 'open' | 'waiting_explanation' | 'resolved' | 'auto_closed';
export const NOTIFICATION_KINDS = ['alert_new', 'explanation_requested', 'explanation_given', 'task_new', 'incoming', 'receipt_overdue',
  'discrepancy_on_mine', 'short_delivery', 'request_progress', 'suggestion_new', 'suggestion_status', 'alert_escalated'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Кнопки §11 по видам — подписи `alerts.action.<id>`; владельцы видов регистрируют их с этими id. */
export const ALERT_ACTIONS: Record<AlertType, readonly string[]> = {
  receipt_discrepancy: ['supplier_claim', 'purchaser_fault', 'sender_fault', 'write_off', 'accept_surplus', 'ask'],
  price_growth: ['accepted', 'ask_purchaser'],
  purchase_duplicate: ['duplicate', 'not_duplicate'],
  receipt_total_mismatch: ['accepted', 'ask_purchaser'],
  not_received: ['accepted'],
  transfer_without_request: ['accepted', 'ask_sender'],
  unplanned_delivery: ['accepted', 'ask'],
  inventory_shortage: ['write_off', 'employee_fault', 'accepted'],
  cash_discrepancy: ['deduct', 'write_off'],
  shift_gap: ['explanation_accepted', 'ask_manager'],
  report_overdue: [],
  z_report_gap: ['assign_check', 'explanation_accepted'],
  cash_refund: ['accepted', 'ask_manager'],
  manager_cash_held: [],
  expense_duplicate: ['duplicate', 'different'],
  founder_payout: ['confirm', 'reject'],
  closed_period_edit: ['allow', 'deny', 'accepted'],
  other_income_missing: ['accepted', 'ask'],
  statement_missing: [],
  account_balance_mismatch: ['fixed', 'explanation_accepted'],
  card_recon_mismatch: ['ask_accountant', 'accepted'],
  payment_without_request: ['return_to_accountant', 'explanation_accepted'],
  advance_overdue: ['accepted', 'ask_purchaser'],
  prepayment_open: ['accepted'],
  supplier_debt_overdue: [],
  payroll_advance_over_limit: ['approved', 'deduct'],
  timesheet_not_closed: [],
  dead_soul: ['checked', 'disable_employee'],
  hr_document_due: ['done'],
  mvd_notice_overdue: ['mark_sent'],
  request_overdue: ['accepted', 'ask_purchaser'],
  cutting_over_waste: ['accepted', 'ask'],
};

/**
 * Кому видна тревога и кто нажимает её кнопки (M.3.9). audience — роли, которым она приходит (уведомление и «Задачи»);
 * resolvers — кто решает (учредитель решает любую видимую, поэтому в resolvers не пишется). Область роли: точка управляющего,
 * обслуживаемые точки менеджера кассы, ИП бухгалтера по ИП (data.legalEntityId). Через `alertEscalationHours` открытая тревога,
 * у которой нет `admin` в audience, попадает и учредителям. Владелец вида может переопределить в registerAlertType.
 */
export type AlertPolicy = { audience: readonly Role[]; resolvers: readonly Role[];
  /** Роли из audience, которые видят тревогу только если они её ответственные (закупщик видит просрочку по своей закупке, а не чужой). */
  onlyResponsible?: readonly Role[] };
const A = 'admin', CH = 'chief_accountant', IP = 'ip_accountant', PM = 'point_manager', PU = 'purchaser';
export const ALERT_POLICY: Record<AlertType, AlertPolicy> = {
  receipt_discrepancy: { audience: [A], resolvers: [] },
  price_growth: { audience: [A, CH], resolvers: [] },
  purchase_duplicate: { audience: [A, CH], resolvers: [] },
  receipt_total_mismatch: { audience: [A, CH], resolvers: [] },
  not_received: { audience: [A], resolvers: [] },
  transfer_without_request: { audience: [A], resolvers: [] },
  unplanned_delivery: { audience: [A], resolvers: [] },
  inventory_shortage: { audience: [A], resolvers: [] },
  cash_discrepancy: { audience: [PM, CH, A], resolvers: [CH] },
  shift_gap: { audience: [PM, CH], resolvers: [CH] },
  report_overdue: { audience: [A], resolvers: [] },
  z_report_gap: { audience: [CH, A], resolvers: [CH] },
  cash_refund: { audience: [CH, A], resolvers: [CH] },
  manager_cash_held: { audience: [CH, A], resolvers: [] },
  expense_duplicate: { audience: [CH], resolvers: [CH] },
  founder_payout: { audience: [A], resolvers: [] },
  closed_period_edit: { audience: [A], resolvers: [] },
  other_income_missing: { audience: [CH, A], resolvers: [CH] },
  statement_missing: { audience: [CH], resolvers: [] },
  account_balance_mismatch: { audience: [IP, CH], resolvers: [CH] },
  card_recon_mismatch: { audience: [CH], resolvers: [CH] },
  payment_without_request: { audience: [CH, A], resolvers: [CH] },
  advance_overdue: { audience: [CH], resolvers: [CH] },
  prepayment_open: { audience: [CH, A], resolvers: [CH] },
  supplier_debt_overdue: { audience: [CH, PU], resolvers: [], onlyResponsible: [PU] },
  payroll_advance_over_limit: { audience: [PM, CH], resolvers: [CH] },
  timesheet_not_closed: { audience: [CH], resolvers: [] },
  dead_soul: { audience: [A, CH], resolvers: [] },
  hr_document_due: { audience: [IP, CH, A], resolvers: [IP] },
  mvd_notice_overdue: { audience: [IP, CH, A], resolvers: [IP] },
  request_overdue: { audience: [A, PU], resolvers: [], onlyResponsible: [PU] },
  cutting_over_waste: { audience: [A], resolvers: [] },
};
export const alertActionLabelKey = (actionId: string) => `alerts.action.${actionId}`;
export const alertTypeLabelKey = (type: string) => `alerts.type.${type}`;

/** Как показать поле data на карточке; поля 'money' по умолчанию (moneyKind 'goods') видят только роли с ценами товара (§9). */
/** `date` — день бизнеса строкой YYYY-MM-DD (срок «Нужно к»): показывается датой, без времени и сдвига пояса. */
export type AlertFieldFormat = 'text' | 'number' | 'qty' | 'money' | 'percent' | 'date' | 'datetime';
/** Что за деньги в поле 'money': 'goods' — цены и стоимость товара (режутся `seesMoney`), 'finance' — деньги второго круга (видят все, кому видна тревога). */
export type AlertMoneyKind = 'goods' | 'finance';
/** Поле data, объявленное видом при registerAlertType: подпись (полный ключ перевода) и формат; unitKey — ключ data с единицей. */
/** `valueKeyPrefix` — текстовое значение это код: подпись берётся из словаря `<префикс>.<код>` (язык экрана), а не из data как есть. */
export type AlertFieldDef = { key: string; labelKey: string; format: AlertFieldFormat; unitKey?: string; moneyKind?: AlertMoneyKind; valueKeyPrefix?: string };
/** Готовое к показу поле карточки: значение из data, единица — из data[unitKey]. */
export type AlertDetail = { key: string; labelKey: string; format: AlertFieldFormat; value: string | number | boolean; unit: string | null; valueKeyPrefix?: string };

export type AlertView = { id: Id; type: AlertType; status: AlertStatus; createdAt: IsoDateTime; openMinutes: number;
  location: { id: Id; name: string } | null; document: { id: Id; type: DocType; number: number } | null;
  product: { id: Id; name: string } | null; responsible: { userId: Id; name: string } | null;
  /** Без денежных полей вида для тех, кто денег не видит (§9). */
  data: Record<string, unknown>;
  /** Поля data по объявлению вида, в его порядке; карточка рисует их сама. */
  details: AlertDetail[];
  actions: { id: string; labelKey: string; needsComment: boolean; needsEmployee: boolean; isAsk: boolean }[];
  explanation: { text: string; at: IsoDateTime; by: string } | null;
  /** Когда открытая тревога дошла до учредителей по сроку `alertEscalationHours`; null — не дошла. */
  escalatedAt: IsoDateTime | null;
  resolution: { actionId: string; comment: string | null; employeeName: string | null; by: string; at: IsoDateTime } | null };

export type NotificationView = { id: Id; kind: NotificationKind; payload: Record<string, unknown>; createdAt: IsoDateTime; read: boolean; href: string | null };
