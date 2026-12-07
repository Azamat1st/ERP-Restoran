// Денежные документы (M.3.2, M.3.4): шапка, события, автомат статусов; движения пишутся при переходе в `done` и
// откатываются обратными строками при отмене. Внутренние функции: права проверяет вызывающий модуль.
import { and, eq } from 'drizzle-orm';
import { approvals, moneyDocEvents, moneyDocPhotos, moneyDocs, settings } from '@/db/schema';
import { isPerformedByAdmin } from '@/domain/identity/context';
import { fail } from '@/domain/ledger/failure';
import { DEFAULT_TIMEZONE, localDateIn, nextNumber, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money } from '@/domain/platform/types';
import { approvalState } from './approvals';
import { MONEY_FLOW_RULE } from './flow';
import { postMoneyMovements, reverseMoneyMovements } from './movements';
import type { MoneyDocStatus, MoneyDocType, MoneyFlow, MoneyLine } from './types';

type DocRow = typeof moneyDocs.$inferSelect;

/** Автомат статусов (M.3.4): передача — `awaiting_counterparty` → `done` / `rejected`; выдача — через утверждение. */
export const MONEY_DOC_TRANSITIONS: Readonly<Record<MoneyDocStatus, readonly MoneyDocStatus[]>> = {
  draft: ['awaiting_counterparty', 'awaiting_approval', 'done', 'cancelled'],
  awaiting_counterparty: ['done', 'rejected', 'cancelled'],
  awaiting_approval: ['approved', 'rejected', 'cancelled'],
  approved: ['done', 'cancelled'],
  done: ['cancelled'],
  rejected: [],
  cancelled: [],
};

/** Вид движения по виду документа, если он один; у остальных (`main_cash_issue`, `founder_payout`…) вид задаёт создатель. */
const DEFAULT_FLOW: Partial<Record<MoneyDocType, MoneyFlow>> = {
  cash_pickup: 'transfer', cash_handover: 'transfer', advance_issue: 'advance_issue', advance_return: 'advance_return',
  founder_payout: 'founder_payout', manager_expense: 'expense', opening_balance: 'opening', money_correction: 'correction',
};
const INITIAL_STATUSES: readonly MoneyDocStatus[] = ['draft', 'awaiting_counterparty', 'awaiting_approval'];
const REASON_REQUIRED: readonly MoneyDocStatus[] = ['rejected', 'cancelled'];
const REASON_MIN = 3;

export type MoneyDocDraft = {
  type: MoneyDocType; status?: MoneyDocStatus; flow?: MoneyFlow | null; locationId?: Id | null; legalEntityId?: Id | null;
  fromPlaceId?: Id | null; toPlaceId?: Id | null; amount: Money; articleId?: Id | null; counterparty?: string | null; reason?: string | null;
  businessDate?: LocalDate | null; counterpartyUserId?: Id | null; correctsDocId?: Id | null; idempotencyKey: string;
  /** Выдача зарплаты и аванса: сотрудник и месяц переходят в строки движений. */
  employeeId?: Id | null; payrollMonth?: string | null;
  /** Выплата учредителю: за какой месяц прибыли (`YYYY-MM`, R51). */
  profitMonth?: string | null;
  photos?: { fileId: Id; role: 'receipt' | 'z_report' | 'invoice' | 'signed_invoice' }[];
};

/** Сегодня по поясу бизнеса (настройки; до первого запуска `DEFAULT_TIMEZONE`). */
export async function businessDateOf(tx: Tx, at: Date): Promise<LocalDate> {
  const [row] = await tx.select({ timezone: settings.timezone }).from(settings).where(eq(settings.id, 1));
  return localDateIn(at, row?.timezone ?? DEFAULT_TIMEZONE);
}

function assertDraftShape(draft: MoneyDocDraft, flow: MoneyFlow | null): void {
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0) fail('VALIDATION', 'money.err.amountInvalid');
  if (!INITIAL_STATUSES.includes(draft.status ?? 'draft')) fail('VALIDATION', 'money.err.statusInitial');
  if (!flow) return;
  const { sign } = MONEY_FLOW_RULE[flow];
  const from = Boolean(draft.fromPlaceId);
  const to = Boolean(draft.toPlaceId);
  const shapeOk = sign === 0 ? (flow === 'opening' || flow === 'correction' ? from !== to : from && to) : sign < 0 ? from && !to : to && !from;
  if (!shapeOk) fail('VALIDATION', 'money.err.docPlaces', { flow });
}

async function findByKey(tx: Tx, ctx: Ctx, key: string): Promise<{ id: Id; number: number; replayed: true } | null> {
  const [found] = await tx.select({ id: moneyDocs.id, number: moneyDocs.number, author: moneyDocs.authorUserId }).from(moneyDocs).where(eq(moneyDocs.idempotencyKey, key));
  if (!found) return null;
  if (found.author !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { id: found.id, number: found.number, replayed: true };
}

/** Новый денежный документ: номер своей серии, автор, сессия; тот же ключ от того же автора — прежний документ. */
export async function createMoneyDoc(tx: Tx, ctx: Ctx, draft: MoneyDocDraft): Promise<{ id: Id; number: number; replayed: boolean }> {
  const existing = await findByKey(tx, ctx, draft.idempotencyKey);
  if (existing) return existing;
  const flow = draft.flow ?? DEFAULT_FLOW[draft.type] ?? null;
  assertDraftShape(draft, flow);
  const status = draft.status ?? 'draft';
  const number = await nextNumber(tx, draft.type);
  const businessDate = draft.businessDate ?? (await businessDateOf(tx, ctx.now));
  const [row] = await tx.insert(moneyDocs).values({ type: draft.type, number, status, flow, locationId: draft.locationId ?? null,
    legalEntityId: draft.legalEntityId ?? null, fromPlaceId: draft.fromPlaceId ?? null, toPlaceId: draft.toPlaceId ?? null, amount: draft.amount,
    articleId: draft.articleId ?? null, counterparty: draft.counterparty ?? null, reason: draft.reason ?? null, businessDate,
    authorUserId: ctx.actor.userId, counterpartyUserId: draft.counterpartyUserId ?? null, sessionId: ctx.actor.sessionId, deviceId: ctx.actor.deviceId,
    createdAt: ctx.now, correctsDocId: draft.correctsDocId ?? null, idempotencyKey: draft.idempotencyKey,
    employeeId: draft.employeeId ?? null, payrollMonth: draft.payrollMonth ?? null, profitMonth: draft.profitMonth ?? null,
  }).onConflictDoNothing({ target: moneyDocs.idempotencyKey }).returning({ id: moneyDocs.id });
  if (!row) return (await findByKey(tx, ctx, draft.idempotencyKey)) as { id: Id; number: number; replayed: true }; // гонка двух одинаковых отправок
  if (draft.photos?.length) await tx.insert(moneyDocPhotos).values(draft.photos.map((p) => ({ docId: row.id, revision: 1, fileId: p.fileId, role: p.role })));
  await tx.insert(moneyDocEvents).values({ docId: row.id, at: ctx.now, actorUserId: ctx.actor.userId, kind: 'created', toStatus: status,
    data: { performedByAdmin: isPerformedByAdmin(ctx), type: draft.type, amount: draft.amount } });
  return { id: row.id, number, replayed: false };
}

async function lockDoc(tx: Tx, docId: Id): Promise<DocRow> {
  const [doc] = await tx.select().from(moneyDocs).where(eq(moneyDocs.id, docId)).for('update');
  if (!doc) fail('NOT_FOUND', 'money.err.docNotFound');
  return doc;
}

/** Строки движений документа: расход / приход одной строкой, перемещение и начальный остаток — по правилу вида. */
function docLines(doc: DocRow): MoneyLine[] {
  const flow = doc.flow as MoneyFlow;
  const base = { flow, articleId: doc.articleId, locationId: doc.locationId, legalEntityId: doc.legalEntityId, businessDate: doc.businessDate,
    employeeId: doc.employeeId, payrollMonth: doc.payrollMonth };
  const lines: MoneyLine[] = [];
  if (doc.fromPlaceId) lines.push({ ...base, placeId: doc.fromPlaceId, amountDelta: -doc.amount });
  if (doc.toPlaceId) lines.push({ ...base, placeId: doc.toPlaceId, amountDelta: doc.amount });
  return lines;
}

export type TransitionArgs = { docId: Id; to: MoneyDocStatus; reason?: string | null; allowOverdraft?: boolean; closedEditId?: Id };

/** Документ с предложением на утверждение идёт дальше только при завершённых шагах (отказ и недоделка — нет). */
async function assertApprovalsComplete(tx: Tx, docId: Id): Promise<void> {
  const rows = await tx.select({ subject: approvals.subject }).from(approvals).where(and(eq(approvals.subjectId, docId), eq(approvals.kind, 'request')));
  for (const { subject } of rows) {
    const state = (await approvalState(tx, subject, [docId])).get(docId);
    if (!state?.complete) fail('CONFLICT', 'money.err.approvalIncomplete', { subject, next: state?.next ?? null, rejected: state?.rejected ?? false });
  }
}

/**
 * Переход статуса по автомату. `done` пишет движения документа (если у него есть вид), `cancelled` из `done` — обратные.
 * `rejected` и `cancelled` требуют причину. Отказ по автомату — CONFLICT `money.err.docTransition`.
 */
export async function transitionMoneyDoc(tx: Tx, ctx: Ctx, args: TransitionArgs): Promise<{ status: MoneyDocStatus }> {
  const doc = await lockDoc(tx, args.docId);
  if (!MONEY_DOC_TRANSITIONS[doc.status].includes(args.to)) fail('CONFLICT', 'money.err.docTransition', { from: doc.status, to: args.to });
  const reason = args.reason?.trim() || null;
  if (REASON_REQUIRED.includes(args.to) && (!reason || reason.length < REASON_MIN)) fail('VALIDATION', 'money.err.reasonShort');
  if (args.to === 'approved' || args.to === 'done') await assertApprovalsComplete(tx, doc.id);
  const source = { kind: 'doc' as const, id: doc.id };
  if (args.to === 'done' && doc.flow) {
    await postMoneyMovements(tx, ctx, { source, revision: doc.currentRevision, lines: docLines(doc), allowOverdraft: args.allowOverdraft, closedEditId: args.closedEditId });
  }
  if (args.to === 'cancelled' && doc.status === 'done') await reverseMoneyMovements(tx, ctx, { source, revision: doc.currentRevision, closedEditId: args.closedEditId });
  await tx.update(moneyDocs).set({ status: args.to, ...(args.to === 'done' ? { confirmedAt: ctx.now } : {}), ...(args.to === 'cancelled' ? { cancelledAt: ctx.now } : {}) })
    .where(eq(moneyDocs.id, doc.id));
  await tx.insert(moneyDocEvents).values({ docId: doc.id, at: ctx.now, actorUserId: ctx.actor.userId, kind: 'status', fromStatus: doc.status, toStatus: args.to, reason });
  return { status: args.to };
}

/**
 * Вторая сторона подтверждает передачу своим входом (`awaiting_counterparty` → `done`, движения пишутся здесь).
 * Автор не подтверждает своё; подтверждение по PIN работника проверяет вызывающий и передаёт `byWorkerPin`.
 */
export async function confirmMoneyDoc(tx: Tx, ctx: Ctx, args: { docId: Id; byWorkerPin?: boolean; allowOverdraft?: boolean }): Promise<{ status: MoneyDocStatus }> {
  const [doc] = await tx.select({ author: moneyDocs.authorUserId, status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, args.docId));
  if (!doc) fail('NOT_FOUND', 'money.err.docNotFound');
  if (doc.status !== 'awaiting_counterparty') fail('CONFLICT', 'money.err.docTransition', { from: doc.status, to: 'done' });
  if (!args.byWorkerPin && doc.author === ctx.actor.userId) fail('FORBIDDEN', 'money.err.selfConfirm');
  return transitionMoneyDoc(tx, ctx, { docId: args.docId, to: 'done', allowOverdraft: args.allowOverdraft });
}
