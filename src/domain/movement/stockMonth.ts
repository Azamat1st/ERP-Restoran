// Закрытый месяц по товару (часть A1, решение 6.5): список месяцев, закрытие учредителем, просьба по документу и её состояние.
// Саму проверку правок держит ledger (`ledger/stockMonth.ts`); разрешение — механизм закрытого дня денег (`closed_period_edit`).
import { and, desc, eq, inArray, min, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { approvals, closedPeriods, documents, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { businessTimeZone, STOCK_MONTH_KIND, STOCK_MONTH_SCOPE, stockMonthLockOf, stockMonthOf } from '@/domain/ledger';
import { canSee } from '@/domain/ledger/access';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { approvalState, closePeriod, requestClosedEditInternal, type ClosedEditData } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import { previousMonth } from '@/domain/platform/businessDay';
import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { isRecountWindowOpen, recountWindowFor } from '@/domain/receiving/window';
import type { ApprovalState } from '@/domain/money/types';
import type { Ctx, Id, IsoDateTime, Result } from '@/domain/platform/types';
import { uuid } from './common';

/** Сколько месяцев показывает экран закрытия (новые сверху). */
export const STOCK_MONTHS_SHOWN = 24;

export type StockMonthRow = { month: string; closed: boolean; closedAt: IsoDateTime | null; closedBy: string | null; canClose: boolean };
export type StockEditPermitState = 'pending' | 'approved' | 'rejected';
export type StockEditPermit = { requestId: Id; state: StockEditPermitState; reason: string; by: string | null; at: IsoDateTime };
/** Состояние документа для карточки: `closed` — месяц закрыт и документ двигал остаток; `canRequest` — можно просить (учредитель — открыть сам). */
export type StockEditState = { month: string; closed: boolean; permit: StockEditPermit | null; canRequest: boolean };

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthSchema = z.string().regex(MONTH_RE, 'errors.field.invalid');

/** Предыдущий месяц `YYYY-MM`. */
export function previousStockMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Следующий месяц `YYYY-MM`. */
const nextStockMonth = (month: string): string => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/**
 * Входящие, у приёмки которых в месяце `month` ещё открыто окно пересчёта: пересчёт правит приёмку, и в закрытом месяце
 * приёмщик получил бы `ledger.err.monthClosed` без пути к разрешению. Окно решает правило владельца (`receiving`), без копии.
 */
async function openRecountsOf(tx: Tx, month: string, timeZone: string, now: Date): Promise<Id[]> {
  const days = previousMonth(`${nextStockMonth(month)}-01`);
  const receiptsOfMonth = tx.select({ id: documents.sourceDocumentId }).from(documents)
    .where(and(eq(documents.type, 'receipt'), ne(documents.status, 'cancelled'), inLocalDaysSql(sql`${documents.createdAt}`, days, timeZone)));
  const incoming = await tx.select({ id: documents.id, type: documents.type, status: documents.status }).from(documents)
    .where(inArray(documents.id, receiptsOfMonth));
  const open: Id[] = [];
  for (const doc of incoming) {
    const window = await recountWindowFor(tx, doc, now);
    if (window && isRecountWindowOpen(window) && stockMonthOf(window.receipt.createdAt, timeZone) === month) open.push(doc.id);
  }
  return open;
}

/** Месяцы от первого документа до прошлого (новые сверху, не больше 24) и закрыт ли каждый. Учредитель и гл. бухгалтер. */
export async function listStockMonths(ctx: Ctx): Promise<Result<StockMonthRow[]>> {
  if (!can(ctx.actor, 'reports.view')) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const tz = await businessTimeZone(tx);
    const [first] = await tx.select({ at: min(documents.createdAt) }).from(documents);
    if (!first?.at) return ok([]);
    const firstMonth = stockMonthOf(first.at, tz);
    const months: string[] = [];
    for (let m = previousStockMonth(stockMonthOf(ctx.now, tz)); m >= firstMonth && months.length < STOCK_MONTHS_SHOWN; m = previousStockMonth(m)) months.push(m);
    const closed = await tx.select({ month: closedPeriods.periodKey, at: closedPeriods.closedAt, by: users.fullName }).from(closedPeriods)
      .leftJoin(users, eq(users.id, closedPeriods.closedByUserId))
      .where(and(eq(closedPeriods.kind, STOCK_MONTH_KIND), eq(closedPeriods.scopeKey, STOCK_MONTH_SCOPE)));
    const byMonth = new Map(closed.map((c) => [c.month, c]));
    const mayClose = can(ctx.actor, 'stock.month.close');
    return ok(months.map((month) => {
      const c = byMonth.get(month);
      return { month, closed: Boolean(c), closedAt: c?.at.toISOString() ?? null, closedBy: c?.by ?? null, canClose: mayClose && !c };
    }));
  });
}

/**
 * Учредитель закрывает прошедший месяц для всей сети; текущий и будущий — VALIDATION; у приёмки месяца открыто окно пересчёта —
 * CONFLICT `movement.stockMonth.err.recountOpen` {month, documentIds}; повтор — та же строка (`replayed`).
 */
export async function closeStockMonth(ctx: Ctx, input: { month: string }): Promise<Result<{ periodId: Id; replayed: boolean }>> {
  const parsed = z.object({ month: monthSchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'stock.month.close')) return err('FORBIDDEN');
  const { month } = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const timeZone = await businessTimeZone(tx);
    if (month >= stockMonthOf(ctx.now, timeZone)) {
      return err('VALIDATION', 'movement.stockMonth.err.notEnded', { fields: { month: 'movement.stockMonth.err.notEnded' } });
    }
    const documentIds = await openRecountsOf(tx, month, timeZone, ctx.now);
    if (documentIds.length > 0) return err('CONFLICT', 'movement.stockMonth.err.recountOpen', { meta: { month, documentIds } });
    const { id, replayed } = await closePeriod(tx, ctx, { kind: STOCK_MONTH_KIND, scopeKey: STOCK_MONTH_SCOPE, periodKey: month });
    const data: { periodId: Id; replayed: boolean } = { periodId: id, replayed };
    return replayed ? { ok: true as const, data, replayed: true } : ok(data);
  }));
}

async function visibleDoc(tx: Tx, ctx: Ctx, documentId: Id) {
  const [doc] = await tx.select().from(documents).where(eq(documents.id, documentId));
  if (!doc || !canSee(ctx.actor, doc)) fail('NOT_FOUND');
  return doc;
}

const requestSchema = z.object({ idempotencyKey: uuid, documentId: uuid,
  reason: z.string().trim().min(3, 'money.err.reasonShort').max(500) });

/**
 * Просьба о правке документа закрытого месяца: сотрудник точки документа (`stock.month.request_edit`) или учредитель — у него разрешено сразу.
 * Месяц документа не закрыт → CONFLICT `movement.stockMonth.err.notClosed`. Решает учредитель кнопкой тревоги `closed_period_edit`.
 */
export async function requestStockEdit(ctx: Ctx, input: { idempotencyKey: string; documentId: Id; reason: string }): Promise<Result<{ requestId: Id; state: ApprovalState }>> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const doc = await visibleDoc(tx, ctx, s.documentId);
    if (!can(ctx.actor, 'stock.month.request_edit', { locationId: doc.locationId })) return err('FORBIDDEN');
    const lock = await stockMonthLockOf(tx, doc);
    if (!lock.closed) return err('CONFLICT', 'movement.stockMonth.err.notClosed', { meta: { month: lock.month } });
    const { replayed, requestId, state } = await requestClosedEditInternal(tx, ctx, { idempotencyKey: s.idempotencyKey, kind: STOCK_MONTH_KIND,
      scopeKey: STOCK_MONTH_SCOPE, periodKey: lock.month, reason: s.reason, documentId: doc.id, locationId: doc.locationId });
    return replayed ? { ok: true as const, data: { requestId, state }, replayed: true } : ok({ requestId, state });
  }));
}

/** Последняя просьба по документу и её состояние: «ждёт решения», «разрешено» (её id — `closedEditId` правки) или «отказано». */
async function latestPermit(tx: Tx, documentId: Id, month: string): Promise<StockEditPermit | null> {
  const [row] = await tx.select({ requestId: approvals.subjectId, data: approvals.data, at: approvals.at, by: users.fullName }).from(approvals)
    .leftJoin(users, eq(users.id, approvals.actorUserId))
    .where(and(eq(approvals.subject, 'closed_period_edit'), eq(approvals.kind, 'request'),
      sql`${approvals.data}->>'kind' = ${STOCK_MONTH_KIND}`, sql`${approvals.data}->>'documentId' = ${documentId}`,
      sql`${approvals.data}->>'periodKey' = ${month}`))
    .orderBy(desc(approvals.at)).limit(1);
  if (!row) return null;
  const state = (await approvalState(tx, 'closed_period_edit', [row.requestId])).get(row.requestId);
  const permitState: StockEditPermitState = state?.rejected ? 'rejected' : state?.complete ? 'approved' : 'pending';
  return { requestId: row.requestId, state: permitState, reason: (row.data as ClosedEditData).reason, by: row.by ?? null, at: row.at.toISOString() };
}

/** Для карточки документа: месяц, закрыт ли он для правки этого документа и последняя просьба. Документ не виден — NOT_FOUND. */
export async function getStockEditState(ctx: Ctx, input: { documentId: Id }): Promise<Result<StockEditState>> {
  const parsed = z.object({ documentId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const doc = await visibleDoc(tx, ctx, parsed.data.documentId);
    const lock = await stockMonthLockOf(tx, doc);
    const permit = lock.closed ? await latestPermit(tx, doc.id, lock.month) : null;
    return ok({ month: lock.month, closed: lock.closed, permit,
      canRequest: lock.closed && can(ctx.actor, 'stock.month.request_edit', { locationId: doc.locationId }) });
  }));
}
