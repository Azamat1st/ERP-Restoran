// Экран учредителей (M-64): выплаты по месяцам и с начала года, разница 50/50, «можно забрать без нехватки».
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { approvals, moneyDocs, moneyMovements, moneyPlaces, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { getPaymentCalendar } from '@/domain/payables';
import { approvalState } from '../approvals';
import { businessDateOf } from '../docs';
import type { MoneyDocStatus, MoneyPlaceKind } from '../types';
import { splitOf, takeableOf, type FounderSplit, type Takeable } from './formulas';
import { listPlannedPayments } from './planned';

const PAYOUT_LIST_LIMIT = 100;
export type FounderPayoutRow = { id: Id; number: number; status: MoneyDocStatus; amount: Money; payeeUserId: Id | null; payee: string; date: string | null; comment: string | null;
  both: boolean; stepsDone: number; nextStep: string | null; canConfirm: boolean };
export type FounderMonth = { month: string; total: Money; byFounder: Record<Id, Money> };
export type FounderOverview = { year: string; today: string; payouts: FounderPayoutRow[]; months: FounderMonth[]; ytd: Money; split: FounderSplit; takeable: Takeable;
  founderMin: Money; founders: { userId: Id; name: string }[] };

async function balanceOfKinds(tx: Parameters<Parameters<typeof withTx>[0]>[0], kinds: MoneyPlaceKind[]): Promise<Money> {
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements)
    .innerJoin(moneyPlaces, eq(moneyPlaces.id, moneyMovements.placeId)).where(inArray(moneyPlaces.kind, kinds));
  return Number(row.sum);
}

/** Видят учредитель и гл. бухгалтер (`founder.payout.create`); остальные роли — FORBIDDEN. */
export async function getFounderOverview(ctx: Ctx): Promise<Result<FounderOverview>> {
  if (!can(ctx.actor, 'founder.payout.create')) return err('FORBIDDEN');
  const calendar = await getPaymentCalendar(ctx);
  const planned = await listPlannedPayments(ctx);
  if (!calendar.ok) return calendar;
  if (!planned.ok) return planned;
  const settings = await getSettings();
  return withTx(async (tx) => {
    const today = await businessDateOf(tx, ctx.now);
    const year = today.slice(0, 4);
    const founders = await tx.select({ userId: users.id, name: users.fullName }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true))).orderBy(users.fullName);
    const docs = await tx.select({ id: moneyDocs.id, number: moneyDocs.number, status: moneyDocs.status, amount: moneyDocs.amount, payeeUserId: moneyDocs.counterpartyUserId,
      payee: users.fullName, date: moneyDocs.businessDate, comment: moneyDocs.reason, authorUserId: moneyDocs.authorUserId })
      .from(moneyDocs).leftJoin(users, eq(users.id, moneyDocs.counterpartyUserId)).where(eq(moneyDocs.type, 'founder_payout')).orderBy(desc(moneyDocs.createdAt)).limit(PAYOUT_LIST_LIMIT);
    const states = await approvalState(tx, 'founder_payout', docs.map((d) => d.id));
    const mine = new Set((docs.length === 0 ? [] : await tx.select({ id: approvals.subjectId }).from(approvals)
      .where(and(eq(approvals.subject, 'founder_payout'), eq(approvals.kind, 'step'), eq(approvals.actorUserId, ctx.actor.userId), inArray(approvals.subjectId, docs.map((d) => d.id))))).map((r) => r.id));
    const payouts = docs.map((d): FounderPayoutRow => {
      const st = states.get(d.id);
      return { id: d.id, number: d.number, status: d.status, amount: d.amount, payeeUserId: d.payeeUserId, payee: d.payee ?? '', date: d.date, comment: d.comment,
        both: (st?.plan.length ?? 1) > 1, stepsDone: st?.done.length ?? 0, nextStep: st?.next ?? null,
        // получатель не открывает подтверждение (`approve`), но закрывает его вторым (`second_approve`); свою подпись повторно не ставят
        canConfirm: d.status === 'awaiting_approval' && !mine.has(d.id) && can(ctx.actor, 'founder.payout.confirm', st?.next === 'approve' ? { payeeUserId: d.payeeUserId ?? undefined } : undefined) };
    });
    const doneThisYear = payouts.filter((p) => p.status === 'done' && p.date?.startsWith(year));
    const byMonth = new Map<string, FounderMonth>();
    for (const p of doneThisYear) {
      const month = (p.date as string).slice(0, 7);
      const row = byMonth.get(month) ?? { month, total: 0, byFounder: {} };
      byMonth.set(month, { month, total: row.total + p.amount, byFounder: { ...row.byFounder, ...(p.payeeUserId ? { [p.payeeUserId]: (row.byFounder[p.payeeUserId] ?? 0) + p.amount } : {}) } });
    }
    const split = splitOf(founders.map((f) => ({ ...f, total: doneThisYear.filter((p) => p.payeeUserId === f.userId).reduce((s, p) => s + p.amount, 0) })));
    const [mainCash, managers, accounts] = await Promise.all([balanceOfKinds(tx, ['main_cash']), balanceOfKinds(tx, ['manager_cash']), balanceOfKinds(tx, ['bank_account'])]);
    const takeable = takeableOf({ mainCash, managers, accounts, calendar: calendar.data.total + planned.data.outTotal, reserve: settings.thresholds.minReserve });
    return ok({ year, today, payouts, months: [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month)), ytd: split.total, split, takeable,
      founderMin: settings.thresholds.founderPayoutBothMin, founders });
  });
}
