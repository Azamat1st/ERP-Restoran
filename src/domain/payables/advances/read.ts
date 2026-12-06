// Чтение подотчёта: «В подотчёте» закупщика и его снимок для работы без сети.
import { and, desc, eq, inArray } from 'drizzle-orm';
import { advances, moneyDocs, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { approvalState } from '@/domain/money';
import { err, ok, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, IsoDateTime, Money, Result } from '@/domain/platform/types';
import { advanceBalanceOf, advanceLimitOf, advanceTotals } from './balance';
import type { AdvanceSnapshot, AdvanceStatus, MyAdvance } from './types';

const HOUR_MS = 3_600_000;
const OPEN = ['issued', 'received', 'reported', 'checked'] as const;

/** Незакрытый подотчёт закупщика или null. Чужой не виден: читается только свой. */
export async function getMyAdvance(ctx: Ctx): Promise<Result<MyAdvance | null>> {
  if (!can(ctx.actor, 'advance.receive', { authorUserId: ctx.actor.userId })) return err('FORBIDDEN');
  return withTx(async (tx) => ok(await myAdvanceIn(tx, ctx)));
}

async function myAdvanceIn(tx: Tx, ctx: Ctx): Promise<MyAdvance | null> {
  const [row] = await tx.select().from(advances).where(and(inArray(advances.status, [...OPEN]), eq(advances.purchaserUserId, ctx.actor.userId)))
    .orderBy(desc(advances.issuedAt)).limit(1);
  if (!row || row.purchaserUserId !== ctx.actor.userId) return null;
  const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, row.moneyDocId));
  const totals = await advanceTotals(tx, { userId: row.purchaserUserId, from: row.issuedAt, to: null });
  const hours = (await getSettings()).thresholds.advanceReportHours;
  return { advanceId: row.id, status: row.status, ...totals, balance: await advanceBalanceOf(tx, row.purchaserUserId), limit: await advanceLimitOf(tx, row.purchaserUserId),
    dueAt: row.receivedAt ? new Date(row.receivedAt.getTime() + hours * HOUR_MS).toISOString() : null, asOf: ctx.now.toISOString(),
    awaitingReceive: row.status === 'issued' && doc?.status === 'approved', returnPending: await returnPendingIn(tx, row.returnDocId) };
}

async function returnPendingIn(tx: Tx, returnDocId: Id | null): Promise<boolean> {
  if (!returnDocId) return false;
  const [d] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, returnDocId));
  return d?.status === 'awaiting_counterparty';
}

/** Остаток для офлайн-кэша закупки: без подотчёта на руках — null (форма не показывает «останется»). */
export async function advanceSnapshotIn(tx: Tx, ctx: Ctx): Promise<AdvanceSnapshot> {
  const [row] = await tx.select({ status: advances.status }).from(advances).where(eq(advances.purchaserUserId, ctx.actor.userId)).orderBy(desc(advances.issuedAt)).limit(1);
  if (!row || row.status === 'issued' || row.status === 'closed') return null;
  return { balance: await advanceBalanceOf(tx, ctx.actor.userId), limit: await advanceLimitOf(tx, ctx.actor.userId), asOf: ctx.now.toISOString() };
}

/** Строка экрана гл. бухгалтера: незакрытый подотчёт закупщика и то, что за ним ждёт решения. */
export type AdvanceRow = { advanceId: Id; purchaserUserId: Id; purchaserName: string; status: AdvanceStatus; amount: Money; issued: Money; spent: Money; returned: Money;
  balance: Money; limit: Money; issuedAt: IsoDateTime; dueAt: IsoDateTime | null;
  /** Документ выдачи (или «компания должна закупщику»), ждущий шага утверждения, и сам шаг. */
  approval: { docId: Id; step: string } | null;
  /** Закупщик вернул деньги, гл. бухгалтер ещё не принял. */
  returnPending: boolean };

/** Незакрытые подотчёты для гл. бухгалтера и учредителя (M-39 – M-43). Остальным — FORBIDDEN. */
export async function listAdvances(ctx: Ctx): Promise<Result<AdvanceRow[]>> {
  if (!can(ctx.actor, 'advance.check')) return err('FORBIDDEN');
  const hours = (await getSettings()).thresholds.advanceReportHours;
  return withTx(async (tx) => {
    const rows = await tx.select({ a: advances, name: users.fullName }).from(advances).innerJoin(users, eq(users.id, advances.purchaserUserId))
      .where(inArray(advances.status, [...OPEN, 'issued'])).orderBy(advances.issuedAt);
    const out: AdvanceRow[] = [];
    for (const { a, name } of rows) {
      const docs = await tx.select({ id: moneyDocs.id, status: moneyDocs.status }).from(moneyDocs)
        .where(inArray(moneyDocs.id, [a.moneyDocId, ...(a.compensationDocId ? [a.compensationDocId] : []), ...(a.returnDocId ? [a.returnDocId] : [])]));
      const pending = docs.find((d) => d.status === 'awaiting_approval' && d.id !== a.returnDocId);
      const step = pending ? (await approvalState(tx, 'advance_issue', [pending.id])).get(pending.id)?.next ?? null : null;
      const totals = await advanceTotals(tx, { userId: a.purchaserUserId, from: a.issuedAt, to: null });
      out.push({ advanceId: a.id, purchaserUserId: a.purchaserUserId, purchaserName: name, status: a.status, amount: a.amount, ...totals,
        balance: await advanceBalanceOf(tx, a.purchaserUserId), limit: await advanceLimitOf(tx, a.purchaserUserId), issuedAt: a.issuedAt.toISOString(),
        dueAt: a.receivedAt ? new Date(a.receivedAt.getTime() + hours * HOUR_MS).toISOString() : null,
        approval: pending && step ? { docId: pending.id, step } : null,
        returnPending: !!a.returnDocId && docs.some((d) => d.id === a.returnDocId && d.status === 'awaiting_counterparty') });
    }
    return ok(out);
  });
}

/** Активные закупщики для формы выдачи: выбирать, кому выдать подотчёт. */
export async function listPurchasers(ctx: Ctx): Promise<Result<{ id: Id; name: string }[]>> {
  if (!can(ctx.actor, 'advance.issue')) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const rows = await tx.select({ id: users.id, name: users.fullName }).from(users).where(and(eq(users.role, 'purchaser'), eq(users.isActive, true))).orderBy(users.fullName);
    return ok(rows);
  });
}
