import { bigint, bigserial, boolean, date, index, integer, jsonb, pgTable, text, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type {
  ApprovalDecision, ApprovalStep, ApprovalSubject, MoneyDocStatus, MoneyDocType, MoneyFlow, MoneyPeriodKind, MoneyPlaceKind,
  MoneySourceKind,
} from '../../domain/money/types';
import { locations, suppliers } from './catalog';
import { money, pk, ts } from './columns';
import { files } from './files';
import { users } from './identity';

/**
 * Места денег; создаются `ensurePlace` при первом обращении. `ref_key` = «вид:ссылка» делает создание идемпотентным.
 * Ссылки на ИП, счета, терминалы и агрегаторы — без внешнего ключа: эти справочники появляются в таске справочников денег.
 */
export const moneyPlaces = pgTable(
  'money_places',
  {
    id: pk(),
    kind: text('kind').$type<MoneyPlaceKind>().notNull(),
    refKey: text('ref_key').notNull().unique(),
    locationId: uuid('location_id').references(() => locations.id),
    userId: uuid('user_id').references(() => users.id),
    refId: uuid('ref_id'),
    legalEntityId: uuid('legal_entity_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('money_places_kind_idx').on(t.kind)],
);

/** Денежный документ. Триггер: меняются только status, current_revision (ровно +1), confirmed_at, cancelled_at; DELETE запрещён. */
export const moneyDocs = pgTable(
  'money_docs',
  {
    id: pk(),
    type: text('type').$type<MoneyDocType>().notNull(),
    number: integer('number').notNull(),
    status: text('status').$type<MoneyDocStatus>().notNull(),
    currentRevision: integer('current_revision').notNull().default(1),
    flow: text('flow').$type<MoneyFlow>(),
    locationId: uuid('location_id').references(() => locations.id),
    legalEntityId: uuid('legal_entity_id'),
    fromPlaceId: uuid('from_place_id').references(() => moneyPlaces.id),
    toPlaceId: uuid('to_place_id').references(() => moneyPlaces.id),
    amount: money('amount').notNull(),
    articleId: uuid('article_id'),
    counterparty: text('counterparty'),
    reason: text('reason'),
    businessDate: date('business_date', { mode: 'string' }),
    authorUserId: uuid('author_user_id').notNull().references(() => users.id),
    counterpartyUserId: uuid('counterparty_user_id').references(() => users.id),
    sessionId: uuid('session_id').notNull(),
    deviceId: text('device_id'),
    createdAt: ts('created_at').notNull(),
    confirmedAt: ts('confirmed_at'),
    cancelledAt: ts('cancelled_at'),
    correctsDocId: uuid('corrects_doc_id').references((): AnyPgColumn => moneyDocs.id),
    /** Выдача зарплаты и зарплатного аванса: сотрудник и расчётный месяц — попадают в строки движений. */
    employeeId: uuid('employee_id'),
    payrollMonth: text('payroll_month'),
    /** Выплата учредителю (R51): «за какой месяц прибыли», `YYYY-MM`; неизменяема (guard `erp_money_docs_guard`). У прочих видов пусто. */
    profitMonth: text('profit_month'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
  },
  (t) => [
    unique('money_docs_type_number_uq').on(t.type, t.number),
    index('money_docs_status_idx').on(t.type, t.status),
    // «Один документ начального остатка на место»: второй (не отменённый) — отказ базы, а команда отвечает CONFLICT раньше.
    uniqueIndex('money_docs_opening_place_uq').on(t.toPlaceId).where(sql`${t.type} = 'opening_balance' and ${t.status} <> 'cancelled'`),
  ],
);

/** ⊘ События денежного документа: создание, переходы, отмена. */
export const moneyDocEvents = pgTable(
  'money_doc_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    docId: uuid('doc_id').notNull().references(() => moneyDocs.id),
    at: ts('at').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    kind: text('kind').notNull(),
    fromStatus: text('from_status').$type<MoneyDocStatus>(),
    toStatus: text('to_status').$type<MoneyDocStatus>(),
    reason: text('reason'),
    data: jsonb('data'),
  },
  (t) => [index('money_doc_events_doc_idx').on(t.docId)],
);

/** ⊘ Фото денежного документа. */
export const moneyDocPhotos = pgTable(
  'money_doc_photos',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    docId: uuid('doc_id').notNull().references(() => moneyDocs.id),
    revision: integer('revision').notNull(),
    fileId: uuid('file_id').notNull().references(() => files.id),
    role: text('role').$type<'receipt' | 'z_report' | 'invoice' | 'signed_invoice'>().notNull(),
  },
  (t) => [index('money_doc_photos_doc_idx').on(t.docId, t.revision)],
);

/**
 * ⊘ Движения денег; остаток места = SUM(amount_delta). Источник — документ, смена, строка выписки или выплата (id без
 * внешнего ключа: таблицы смен, банка и зарплаты строят другие таски). Обратная строка ссылается на исходную в `reverses_id`.
 */
export const moneyMovements = pgTable(
  'money_movements',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    sourceKind: text('source_kind').$type<MoneySourceKind>().notNull(),
    sourceId: uuid('source_id').notNull(),
    revision: integer('revision').notNull(),
    placeId: uuid('place_id').references(() => moneyPlaces.id),
    amountDelta: money('amount_delta').notNull(),
    flow: text('flow').$type<MoneyFlow>().notNull(),
    articleId: uuid('article_id'),
    locationId: uuid('location_id').references(() => locations.id),
    legalEntityId: uuid('legal_entity_id'),
    employeeId: uuid('employee_id'),
    payrollMonth: text('payroll_month'),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    businessDate: date('business_date', { mode: 'string' }),
    reversesId: bigint('reverses_id', { mode: 'number' }),
    /** Разрешение учредителя на правку закрытого периода, по которому записана строка (одно разрешение — одна запись). */
    closedEditId: uuid('closed_edit_id'),
    at: ts('at').notNull(),
  },
  (t) => [
    index('money_movements_place_at_idx').on(t.placeId, t.at),
    index('money_movements_source_idx').on(t.sourceKind, t.sourceId, t.revision),
    index('money_movements_location_date_idx').on(t.locationId, t.businessDate),
    index('money_movements_closed_edit_idx').on(t.closedEditId),
    // строку нельзя обратить дважды: вторая обратная ссылка на ту же исходную — отказ базы
    uniqueIndex('money_movements_reverses_uq').on(t.reversesId).where(sql`${t.reversesId} is not null`),
  ],
);

/** ⊘ Шаги утверждения. Состояние считается по строкам при чтении; строка `request` хранит план шагов и автора. */
export const approvals = pgTable(
  'approvals',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    subject: text('subject').$type<ApprovalSubject>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    kind: text('kind').$type<'request' | 'step'>().notNull(),
    plan: text('plan').$type<ApprovalStep>().array(),
    step: text('step').$type<ApprovalStep>(),
    decision: text('decision').$type<ApprovalDecision>(),
    actorUserId: uuid('actor_user_id').notNull().references(() => users.id),
    comment: text('comment'),
    /** Шаг сделан учредителем за пустующую роль гл. бухгалтера. */
    roleVacant: boolean('role_vacant').notNull().default(false),
    data: jsonb('data'),
    at: ts('at').notNull(),
  },
  (t) => [
    index('approvals_subject_idx').on(t.subject, t.subjectId),
    // Один шаг одного утверждения — одна запись: повтор того же шага — отказ базы.
    uniqueIndex('approvals_step_uq').on(t.subject, t.subjectId, t.step).where(sql`${t.kind} = 'step'`),
    uniqueIndex('approvals_request_uq').on(t.subject, t.subjectId).where(sql`${t.kind} = 'request'`),
  ],
);

/** ⊘ Закрытые периоды: день точки (`scope_key` = id точки), неделя банка, табель и месяц зарплаты. */
export const closedPeriods = pgTable(
  'closed_periods',
  {
    id: pk(),
    kind: text('kind').$type<MoneyPeriodKind>().notNull(),
    scopeKey: text('scope_key').notNull(),
    periodKey: text('period_key').notNull(),
    closedAt: ts('closed_at').notNull(),
    closedByUserId: uuid('closed_by_user_id').references(() => users.id),
  },
  (t) => [unique('closed_periods_uq').on(t.kind, t.scopeKey, t.periodKey)],
);
