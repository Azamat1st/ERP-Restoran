// Чтение передач и главной кассы: список по видимости роли, «На руках» менеджера, главная касса, книга места.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { cashTransfers, expenseArticles, locations, moneyDocs, moneyMovements, moneyPlaces, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { approvalState } from '@/domain/money';
import { err, ok, withTx } from '@/domain/platform';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { mainPlace, managerPlace, placeBalance, type TransferKind } from './shared';

const DAY_MS = 86_400_000;

export type TransferListRow = { id: Id; number: number; kind: TransferKind; status: string; amount: Money; locationId: Id | null; locationName: string | null;
  authorName: string; createdAt: Date; confirmedAt: Date | null; diff: Money | null; shortageStatus: string | null; shortageAmount: Money | null; transferId: Id };

const isNetwork = (ctx: Ctx) => ctx.actor.role === 'admin' || ctx.actor.role === 'chief_accountant';

/** Передачи, видимые роли: учредитель и гл. бухгалтер — все; менеджер кассы — свои; управляющий — снятия у своей точки. «В пути» = `awaiting_counterparty`. */
export async function listTransfers(ctx: Ctx, input: { limit?: number; onlyOpen?: boolean } = {}): Promise<Result<TransferListRow[]>> {
  return withTx(async (tx) => {
    const point = ctx.actingLocationId ?? null;
    if (!isNetwork(ctx) && ctx.actor.role !== 'cash_manager' && !(ctx.actor.role === 'point_manager' && point)) return err('FORBIDDEN');
    const author = alias(users, 'author');
    const conditions = [inArray(moneyDocs.type, ['cash_pickup', 'cash_handover', 'main_cash_recount'])];
    if (input.onlyOpen) conditions.push(eq(moneyDocs.status, 'awaiting_counterparty'));
    if (ctx.actor.role === 'cash_manager') conditions.push(eq(moneyDocs.authorUserId, ctx.actor.userId));
    if (ctx.actor.role === 'point_manager') conditions.push(eq(moneyDocs.locationId, point as Id), eq(moneyDocs.type, 'cash_pickup'));
    const rows = await tx.select({ doc: moneyDocs, t: cashTransfers, locationName: locations.name, authorName: author.fullName }).from(moneyDocs)
      .innerJoin(cashTransfers, eq(cashTransfers.moneyDocId, moneyDocs.id)).innerJoin(author, eq(author.id, moneyDocs.authorUserId))
      .leftJoin(locations, eq(locations.id, moneyDocs.locationId)).where(and(...conditions)).orderBy(desc(moneyDocs.createdAt)).limit(input.limit ?? 50);
    return ok(rows.map((r) => ({ id: r.doc.id, number: r.doc.number, kind: r.t.kind, status: r.doc.status, amount: r.doc.amount, locationId: r.doc.locationId,
      locationName: r.locationName, authorName: r.authorName, createdAt: r.doc.createdAt, confirmedAt: r.doc.confirmedAt,
      // слепота: сторона, которая подтверждает, не видит книгу и разницу отправителя до подтверждения
      diff: ctx.actor.userId === r.doc.authorUserId || isNetwork(ctx) ? r.t.diff : null, shortageStatus: r.t.shortageStatus, shortageAmount: r.t.shortageAmount, transferId: r.t.id })));
  });
}

export type HandoverState = { onHand: Money; limit: Money; days: number; heldSince: Date | null; heldDays: number; overLimit: boolean; overDays: boolean; due: boolean };

/** «На руках» менеджера и срок без сдачи (M-29): с первого подтверждённого снятия после последней сдачи; выше лимита или ≥ N дней — пора сдавать. */
export async function handoverStateOf(tx: Tx, userId: Id, now: Date): Promise<HandoverState> {
  const { thresholds } = await getSettings();
  const place = await managerPlace(tx, userId, now);
  const onHand = await placeBalance(tx, place);
  const [last] = await tx.select({ at: sql<Date | null>`max(${moneyDocs.confirmedAt})` }).from(moneyDocs)
    .where(and(eq(moneyDocs.type, 'cash_handover'), eq(moneyDocs.fromPlaceId, place), eq(moneyDocs.status, 'done')));
  const [first] = await tx.select({ at: sql<Date | null>`min(${moneyDocs.confirmedAt})` }).from(moneyDocs)
    .where(and(eq(moneyDocs.type, 'cash_pickup'), eq(moneyDocs.toPlaceId, place), eq(moneyDocs.status, 'done'),
      last?.at ? sql`${moneyDocs.confirmedAt} > ${last.at}` : sql`true`));
  const heldSince = onHand > 0 ? (first?.at ? new Date(first.at) : null) : null;
  const heldDays = heldSince ? Math.floor((now.getTime() - heldSince.getTime()) / DAY_MS) : 0;
  const overLimit = onHand > thresholds.managerCashLimit;
  const overDays = onHand > 0 && heldDays >= thresholds.managerHandoverDays;
  return { onHand, limit: thresholds.managerCashLimit, days: thresholds.managerHandoverDays, heldSince, heldDays, overLimit, overDays, due: overLimit || overDays };
}

export type CashSummary = HandoverState & { inTransit: Money };

/** Числа главной `/cash`: на руках, лимит, сколько в пути к главной кассе. */
export async function getCashSummary(ctx: Ctx): Promise<Result<CashSummary>> {
  if (ctx.actor.role !== 'cash_manager' && ctx.actor.role !== 'admin') return err('FORBIDDEN');
  return withTx(async (tx) => {
    const state = await handoverStateOf(tx, ctx.actor.userId, ctx.now);
    const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyDocs.amount}), 0)` }).from(moneyDocs)
      .where(and(eq(moneyDocs.type, 'cash_handover'), eq(moneyDocs.status, 'awaiting_counterparty'), eq(moneyDocs.authorUserId, ctx.actor.userId)));
    return ok({ ...state, inTransit: Number(row.sum) });
  });
}

export type ManagerCashRow = HandoverState & { userId: Id; name: string };

/** Деньги у каждого менеджера кассы в реальном времени (M-29): учредитель и гл. бухгалтер. */
export async function listManagerCash(ctx: Ctx): Promise<Result<ManagerCashRow[]>> {
  if (!isNetwork(ctx)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const managers = await tx.select({ id: users.id, name: users.fullName }).from(users).where(and(eq(users.role, 'cash_manager'), eq(users.isActive, true))).orderBy(users.fullName);
    const rows: ManagerCashRow[] = [];
    for (const m of managers) rows.push({ userId: m.id, name: m.name, ...(await handoverStateOf(tx, m.id, ctx.now)) });
    return ok(rows);
  });
}

export type MainCashView = { balance: Money; pendingIssues: { id: Id; number: number; amount: Money; flow: string | null; next: string | null }[];
  lastAudit: { at: Date; diff: Money } | null };

/** Главная касса: остаток по книге, выдачи на утверждении, последний пересчёт. */
export async function getMainCash(ctx: Ctx): Promise<Result<MainCashView>> {
  if (!can(ctx.actor, 'cash.main.issue') && !can(ctx.actor, 'cash.audit.run')) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const balance = await placeBalance(tx, await mainPlace(tx, ctx.now));
    const issues = await tx.select({ id: moneyDocs.id, number: moneyDocs.number, amount: moneyDocs.amount, flow: moneyDocs.flow }).from(moneyDocs)
      .where(and(inArray(moneyDocs.type, ['main_cash_issue', 'manager_expense']), eq(moneyDocs.status, 'awaiting_approval'))).orderBy(moneyDocs.createdAt);
    const states = await approvalState(tx, 'main_cash_issue', issues.map((i) => i.id));
    const [audit] = await tx.select({ at: moneyDocs.confirmedAt, diff: cashTransfers.diff }).from(moneyDocs).innerJoin(cashTransfers, eq(cashTransfers.moneyDocId, moneyDocs.id))
      .where(and(eq(moneyDocs.type, 'main_cash_recount'), eq(moneyDocs.status, 'done'))).orderBy(desc(moneyDocs.confirmedAt)).limit(1);
    return ok({ balance, pendingIssues: issues.map((i) => ({ ...i, next: states.get(i.id)?.next ?? null })),
      lastAudit: audit?.at ? { at: audit.at, diff: audit.diff ?? 0 } : null });
  });
}

export type BookRow = { at: Date; flow: string; amountDelta: Money; docNumber: number | null; docType: string | null };

/** Книга места: `manager` — деньги менеджера кассы (свои; учредитель и гл. бухгалтер — любого); `point` — касса точки. */
export async function getCashBook(ctx: Ctx, input: { scope: 'manager' | 'point'; locationId?: string; userId?: string; limit?: number }): Promise<Result<{ balance: Money; rows: BookRow[] }>> {
  return withTx(async (tx) => {
    let placeId: Id;
    if (input.scope === 'manager') {
      const userId = isNetwork(ctx) && input.userId ? input.userId : ctx.actor.userId;
      if (ctx.actor.role !== 'cash_manager' && !isNetwork(ctx)) return err('FORBIDDEN');
      placeId = await managerPlace(tx, userId, ctx.now);
    } else {
      const locationId = input.locationId ?? ctx.actingLocationId;
      if (!locationId || !(can(ctx.actor, 'cash.shift.work', { locationId }) || can(ctx.actor, 'cash.report.check'))) return err('FORBIDDEN');
      const [place] = await tx.select({ id: moneyPlaces.id }).from(moneyPlaces).where(eq(moneyPlaces.refKey, `point_till:${locationId}`));
      if (!place) return ok({ balance: 0, rows: [] });
      placeId = place.id;
    }
    const rows = await tx.select({ at: moneyMovements.at, flow: moneyMovements.flow, amountDelta: moneyMovements.amountDelta, docNumber: moneyDocs.number, docType: moneyDocs.type })
      .from(moneyMovements).leftJoin(moneyDocs, and(eq(moneyMovements.sourceKind, 'doc'), eq(moneyDocs.id, moneyMovements.sourceId))).where(eq(moneyMovements.placeId, placeId))
      .orderBy(desc(moneyMovements.at), desc(moneyMovements.id)).limit(input.limit ?? 100);
    return ok({ balance: await placeBalance(tx, placeId), rows });
  });
}

export type ExpenseForm = { max: Money; articles: { id: Id; name: string; systemCode: string | null; receiptPhotoMin: Money | null }[] };

/** Форма «Расход менеджера»: статьи (активные) и порог, выше которого расход уходит на проверку гл. бухгалтера. */
export async function getExpenseForm(ctx: Ctx): Promise<Result<ExpenseForm>> {
  if (!can(ctx.actor, 'cash.manager_expense')) return err('FORBIDDEN');
  const [settings, rows] = await Promise.all([getSettings(), withTx((tx) => tx.select({ id: expenseArticles.id, name: expenseArticles.name, systemCode: expenseArticles.systemCode, receiptPhotoMin: expenseArticles.receiptPhotoMin })
    .from(expenseArticles).where(eq(expenseArticles.isActive, true)).orderBy(expenseArticles.name))]);
  return ok({ max: settings.thresholds.managerExpenseMax, articles: rows });
}
