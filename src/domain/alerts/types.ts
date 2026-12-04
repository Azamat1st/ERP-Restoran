// Типы alerts («Границы» → alerts). Только типы и константы: безопасно для браузера.
import type { DocType, Id, IsoDateTime } from '@/domain/platform/types';

export const ALERT_TYPES = ['receipt_discrepancy', 'price_growth', 'purchase_duplicate', 'receipt_total_mismatch',
  'not_received', 'transfer_without_request', 'unplanned_delivery', 'inventory_shortage'] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertStatus = 'open' | 'waiting_explanation' | 'resolved' | 'auto_closed';
export const NOTIFICATION_KINDS = ['alert_new', 'explanation_requested', 'explanation_given', 'task_new', 'incoming', 'receipt_overdue',
  'discrepancy_on_mine', 'short_delivery', 'request_progress', 'suggestion_new', 'suggestion_status'] as const;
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
};
export const alertActionLabelKey = (actionId: string) => `alerts.action.${actionId}`;
export const alertTypeLabelKey = (type: string) => `alerts.type.${type}`;

/** Как показать поле data на карточке; поля 'money' видят только админ и закупщик (§9). */
export type AlertFieldFormat = 'text' | 'number' | 'qty' | 'money' | 'percent' | 'datetime';
/** Поле data, объявленное видом при registerAlertType: подпись (полный ключ перевода) и формат; unitKey — ключ data с единицей. */
export type AlertFieldDef = { key: string; labelKey: string; format: AlertFieldFormat; unitKey?: string };
/** Готовое к показу поле карточки: значение из data, единица — из data[unitKey]. */
export type AlertDetail = { key: string; labelKey: string; format: AlertFieldFormat; value: string | number | boolean; unit: string | null };

export type AlertView = { id: Id; type: AlertType; status: AlertStatus; createdAt: IsoDateTime; openMinutes: number;
  location: { id: Id; name: string } | null; document: { id: Id; type: DocType; number: number } | null;
  product: { id: Id; name: string } | null; responsible: { userId: Id; name: string } | null;
  /** Без денежных полей вида для тех, кто денег не видит (§9). */
  data: Record<string, unknown>;
  /** Поля data по объявлению вида, в его порядке; карточка рисует их сама. */
  details: AlertDetail[];
  actions: { id: string; labelKey: string; needsComment: boolean; needsEmployee: boolean; isAsk: boolean }[];
  explanation: { text: string; at: IsoDateTime; by: string } | null;
  resolution: { actionId: string; comment: string | null; employeeName: string | null; by: string; at: IsoDateTime } | null };

export type NotificationView = { id: Id; kind: NotificationKind; payload: Record<string, unknown>; createdAt: IsoDateTime; read: boolean; href: string | null };
