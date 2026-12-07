// Чтение подотчёта: «В подотчёте» закупщика и его снимок для работы без сети.
import { and, desc, eq, inArray } from 'drizzle-orm';
import { advances, bankAccounts, documents, moneyDocs, moneyPlaces, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { approvalState } from '@/domain/money';
import { z } from 'zod';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, IsoDateTime, Money, Result } from '@/domain/platform/types';
import { advanceBalanceOf, advanceLimitOf } from './balance';
import { advanceOfPurchase, advanceTotalsOf } from './links';
import type { AdvanceReturnTo, AdvanceSnapshot, AdvanceStatus, MyAdvance, PurchaseAdvance } from './types';

const HOUR_MS = 3_600_000;
const DOC_ID = z.object({ documentId: z.uuid('errors.field.invalid') });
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
  const [doc] = await tx.select({ status: moneyDocs.status, fromPlaceId: moneyDocs.fromPlaceId }).from(moneyDocs).where(eq(moneyDocs.id, row.moneyDocId));
  const totals = (await advanceTotalsOf(tx, [row.id])).get(row.id);
  const hours = (await getSettings()).thresholds.advanceReportHours;
  return { advanceId: row.id, status: row.status, amount: row.amount, issued: 0, spent: 0, returned: 0, remaining: 0, purchases: 0, ...totals,
    returnTo: await returnToOf(tx, doc?.fromPlaceId ?? null), balance: await advanceBalanceOf(tx, row.purchaserUserId), limit: await advanceLimitOf(tx, row.purchaserUserId),
    dueAt: row.receivedAt ? new Date(row.receivedAt.getTime() + hours * HOUR_MS).toISOString() : null, asOf: ctx.now.toISOString(),
    awaitingReceive: row.status === 'issued' && doc?.status === 'approved', returnPending: await returnPendingIn(tx, row.returnDocId) };
}

/** Куда вернуть остаток: место, откуда выдали; счёт ИП — с названием банка и номером, как в форме выдачи. */
async function returnToOf(tx: Tx, fromPlaceId: Id | null): Promise<AdvanceReturnTo> {
  if (!fromPlaceId) return { kind: 'main_cash' };
  const [place] = await tx.select({ kind: moneyPlaces.kind, refId: moneyPlaces.refId }).from(moneyPlaces).where(eq(moneyPlaces.id, fromPlaceId));
  if (place?.kind !== 'bank_account' || !place.refId) return { kind: 'main_cash' };
  const [acc] = await tx.select({ bank: bankAccounts.bank, number: bankAccounts.accountNumber }).from(bankAccounts).where(eq(bankAccounts.id, place.refId));
  return { kind: 'bank_account', name: acc ? `${acc.bank} ${acc.number}` : '' };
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
  /** Закупок, привязанных к выдаче. */
  purchases: number;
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
    const sums = await advanceTotalsOf(tx, rows.map((r) => r.a.id));
    const out: AdvanceRow[] = [];
    for (const { a, name } of rows) {
      const docs = await tx.select({ id: moneyDocs.id, status: moneyDocs.status }).from(moneyDocs)
        .where(inArray(moneyDocs.id, [a.moneyDocId, ...(a.compensationDocId ? [a.compensationDocId] : []), ...(a.returnDocId ? [a.returnDocId] : [])]));
      const pending = docs.find((d) => d.status === 'awaiting_approval' && d.id !== a.returnDocId);
      const step = pending ? (await approvalState(tx, 'advance_issue', [pending.id])).get(pending.id)?.next ?? null : null;
      const t = sums.get(a.id);
      out.push({ advanceId: a.id, purchaserUserId: a.purchaserUserId, purchaserName: name, status: a.status, amount: a.amount,
        issued: t?.issued ?? 0, spent: t?.spent ?? 0, returned: t?.returned ?? 0, purchases: t?.purchases ?? 0,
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

/**
 * Карточка закупки: из какой выдачи она оплачена (R32). Видят автор, учредитель и гл. бухгалтер; остальным — FORBIDDEN.
 * Не закупка «из подотчёта» — null; закупка из подотчёта без выдачи — «Не привязана к выдаче».
 */
export async function getPurchaseAdvance(ctx: Ctx, input: { documentId: Id }): Promise<Result<PurchaseAdvance | null>> {
  const parsed = DOC_ID.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [doc] = await tx.select({ type: documents.type, author: documents.authorUserId, method: documents.paymentMethod }).from(documents)
      .where(eq(documents.id, input.documentId));
    if (!doc || doc.type !== 'purchase') return err('NOT_FOUND');
    if (doc.author !== ctx.actor.userId && !can(ctx.actor, 'advance.check')) return err('FORBIDDEN');
    if (doc.method !== 'advance') return ok(null);
    const link = await advanceOfPurchase(tx, input.documentId);
    return ok<PurchaseAdvance>(link ? { kind: 'linked', advanceId: link.advanceId, issuedAt: link.issuedAt.toISOString() } : { kind: 'unlinked' });
  });
}
