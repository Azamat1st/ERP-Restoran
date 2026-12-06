// Общие типы слоя домена («Границы и швы» → «Общие типы и platform»).
// Только типы и константы: файл безопасно импортировать из браузерного кода.

export type Id = string; // uuid v4
export type Money = number; // целое, копейки
export type Qty = number; // в базовой единице товара; кг и л — до 3 знаков, шт — целое
export type IsoDateTime = string; // ISO-8601, UTC
export type LocalDate = string; // 'YYYY-MM-DD' в часовом поясе бизнеса

export const LOCALES = ['ru', 'uz'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'ru';

/**
 * admin — учредитель; point_manager — «Управляющий» (подпись в common.role); chief_accountant, ip_accountant и cash_manager —
 * роли второго круга (деньги и зарплата). Пустующую роль заменяет учредитель: can() пускает admin во все права.
 */
export const ROLES = [
  'admin', 'purchaser', 'point_manager', 'cex_receiver', 'warehouse_receiver',
  'chief_accountant', 'ip_accountant', 'cash_manager',
] as const;
export type Role = (typeof ROLES)[number];

export const LOCATION_TYPES = ['warehouse', 'cex', 'restaurant', 'market'] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

/** Вид цеха (`locations.cex_kind`): есть только у точки типа `cex`; прежние цеха — мясные. Разделка — у мясного, рецепты — у производственного. */
export const CEX_KINDS = ['meat', 'production'] as const;
export type CexKind = (typeof CEX_KINDS)[number];

export const BASE_UNITS = ['kg', 'l', 'pcs'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export const DOC_TYPES = [
  'purchase', 'receipt', 'transfer', 'supplier_return', 'issue', 'output', 'write_off', 'inventory', 'cutting', 'production', 'sale',
] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** Документы цеха со строками обоих знаков (`document_lines.direction`): разделка и выпуск по рецепту. Приходные строки несут себестоимость. */
export const PRODUCTION_DOC_TYPES = ['cutting', 'production'] as const satisfies readonly DocType[];

export type DocKind =
  | 'self' | 'supplier_order' | 'unplanned'
  | 'by_request' | 'without_request' | 'return'
  | 'opening' | 'regular' | 'shelf_count'
  | null;

export const DOC_STATUSES = [
  'ordered', 'in_transit', 'received', 'received_with_discrepancy', 'awaiting_invoice',
  'done', 'posted', 'counting', 'finished', 'cancelled',
] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const REQUEST_STATUSES = ['submitted', 'in_progress', 'done', 'closed', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const TASK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/**
 * Серии номеров денежных документов и заявок на оплату (M.3.2): по одной на вид, номер только для людей.
 * Последовательности `number_<серия>` создаёт миграция.
 */
export const MONEY_NUMBER_SERIES = [
  'cash_pickup', 'cash_handover', 'main_cash_issue', 'main_cash_recount', 'advance_issue', 'advance_return',
  'founder_payout', 'cash_audit', 'manager_expense', 'opening_balance', 'money_correction', 'payment_request',
] as const;

/** Серии сквозных номеров: по одной на вид документа, на заявки (§7 «Номера») и на денежные документы. */
export const NUMBER_SERIES = [...DOC_TYPES, 'request', ...MONEY_NUMBER_SERIES] as const;
export type NumberSeries = (typeof NUMBER_SERIES)[number];

export type Actor = {
  userId: Id;
  fullName: string;
  role: Role;
  locationId: Id | null;
  locale: Locale;
  sessionId: Id;
  deviceId: string | null;
  /**
   * Точки менеджера кассы (пусто в базе = все активные рестораны и Маркет — здесь уже развёрнуто); у остальных ролей [].
   * Необязательное поле только ради старых литералов Actor (скрипты, тесты): `getSession` и мир тестов заполняют его всегда.
   * Единственный список: из него же подпись «N точек» и область `moneyScope`.
   */
  servedLocationIds?: readonly Id[];
  /** ИП, где пользователь — бухгалтер (`legal_entities.accountant_user_id`); только у `ip_accountant`, у остальных []. */
  legalEntityIds?: readonly Id[];
};

import type { Workspace } from '@/domain/identity/types';

export type Ctx = {
  actor: Actor;
  now: Date;
  /** Точка, за которую выполняется команда: у сотрудника — точка учётки, у админа — выбранная в «Работать за точку» (иначе null). */
  actingLocationId: Id | null;
  /** Где человек работает (U.3.3): меню, главная, подписи. Права не расширяет. Заполняет `buildCtx`; у литералов Ctx в скриптах и тестах может не быть. */
  workspace?: Workspace;
};

/** Фоновые проверки, без пользователя. */
export type SysCtx = { now: Date };

export const ERROR_CODES = [
  'VALIDATION', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT', 'RATE_LIMITED',
  'UNAUTHENTICATED', 'PIN_INVALID', 'SETUP_REQUIRED', 'SETUP_DONE',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export type DomainError = {
  code: ErrorCode;
  /** Ключ next-intl, напр. 'errors.forbidden'. */
  messageKey: string;
  /** Поле → ключ перевода. */
  fields?: Record<string, string>;
  /** attemptsLeft, retryAt, by, at … */
  meta?: Record<string, unknown>;
};

export type Result<T> = { ok: true; data: T; replayed?: boolean } | { ok: false; error: DomainError };

export const PAGE_DEFAULT_LIMIT = 50;
export const PAGE_MAX_LIMIT = 200;
export type PageReq = { cursor?: string | null; limit?: number };
export type Page<T> = { items: T[]; nextCursor: string | null };

/** HTTP-коды для route handlers; тело ответа всегда Result. */
export const HTTP_STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION: 422,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  UNAUTHENTICATED: 401,
  PIN_INVALID: 422,
  SETUP_REQUIRED: 409,
  SETUP_DONE: 409,
};

/** Рабочие сущности, чьи изменения статуса пишутся в entity_events (D02). У тревог свои alert_events. */
export const EVENT_ENTITIES = [
  'request', 'task', 'discrepancy', 'suggestion', 'inventory_draft',
  // второй круг (M.3.6): рабочие сущности денег и зарплаты с изменяемым статусом
  'payment_request', 'advance', 'employee', 'employee_request', 'payroll_adjustment', 'payroll_payout', 'hr_document',
] as const;
export type EventEntity = (typeof EVENT_ENTITIES)[number];

/** Подвиды документов (§7) — подписи в common.docKind. */
export const DOC_KINDS = ['self', 'supplier_order', 'unplanned', 'by_request', 'without_request', 'return', 'opening', 'regular', 'shelf_count'] as const;
export const ALERT_STATUSES = ['open', 'waiting_explanation', 'resolved', 'auto_closed'] as const;
export const DISCREPANCY_STATUSES = ['open', 'resolved', 'superseded'] as const;
export const SUGGESTION_STATUSES = ['new', 'accepted', 'rejected'] as const;
