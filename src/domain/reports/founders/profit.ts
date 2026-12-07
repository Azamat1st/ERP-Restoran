// Распределение прибыли за месяц (R51, D15): прибыль = итог ОПиУ сети за месяц (`pnlTotal`), доля каждого учредителя по действующей
// установке долей (нет установки — поровну между нынешними активными учредителями, с меткой), «выплачено» — подтверждённые выплаты
// с этим месяцем, «осталось» = доля − выплачено.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { moneyDocs, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { activeFounders, founderSharesFor, lastPaidProfitMonth, monthSchema, nextMonth, openSharesMonth, SHARE_BP_TOTAL, splitProfit, type FounderShareSet } from '@/domain/money/founders';
import { ok, err, validationError, withTx, type Tx } from '@/domain/platform';
import { previousMonth } from '@/domain/platform/businessDay';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { pnlTotal } from '../defs/pnl';

const BP_PER_PCT = 100;
const schema = z.object({ month: monthSchema });

export type ProfitRow = { userId: Id; name: string; pct: number; share: Money; paid: Money; left: Money };
export type OutsideRow = { userId: Id; name: string; paid: Money };
/** Учредитель в листе «Изменить доли»: процент из действующей установки, новому учредителю — `null` (пусто). */
export type SharesEditFounder = { userId: Id; name: string; pct: number | null };
export type ProfitDistribution = {
  month: string;
  profit: Money;
  /** Долей нет — поровну между нынешними активными учредителями (метка «доли не заданы»). */
  sharesDefault: boolean;
  /** С какого месяца действует установка; поровну — `null`. */
  sharesFrom: string | null;
  rows: ProfitRow[];
  /** Выплаты «за этот месяц» людям вне таблицы долей (отключённый учредитель, новый после установки) — отдельной строкой, по имени. */
  outsideRows: OutsideRow[];
  /** Лист «Изменить доли»: нынешние активные учредители и месяц, с которого новые доли предлагаются по умолчанию. */
  sharesEdit: { fromMonth: string; founders: SharesEditFounder[] };
};

/** Период месяца `YYYY-MM`: с 1-го по последнее число (то же правило, что «прошлый месяц»). */
export function monthPeriod(month: string): { from: string; to: string } {
  return previousMonth(`${nextMonth(month)}-01`);
}

const equalPct = (count: number): number => Math.round(SHARE_BP_TOTAL / count) / BP_PER_PCT;
const pctOf = (set: FounderShareSet, userId: Id): number | null => {
  const share = set.shares.find((s) => s.userId === userId);
  return share ? share.bp / BP_PER_PCT : null;
};

/** Лист долей — по нынешним активным учредителям: проценты установки, действующей с предложенного месяца, без установки — поровну.
 * Месяц — просматриваемый, если по нему и позже выплат нет, иначе следующий за последним оплаченным (оплаченное не переписывается). */
async function sharesEdit(tx: Tx, month: string): Promise<ProfitDistribution['sharesEdit']> {
  const fromMonth = openSharesMonth(month, await lastPaidProfitMonth(tx));
  const founders = await activeFounders(tx);
  const set = await founderSharesFor(tx, fromMonth);
  return { fromMonth, founders: founders.map((f) => ({ userId: f.id, name: f.name, pct: set ? pctOf(set, f.id) : equalPct(founders.length) })) };
}

/** Подтверждённые выплаты учредителям «за этот месяц» по получателю — все, а не только участникам установки. */
async function paidByPerson(tx: Tx, month: string): Promise<Map<Id, Money>> {
  const rows = await tx.select({ userId: moneyDocs.counterpartyUserId, paid: sql<string>`sum(${moneyDocs.amount})` }).from(moneyDocs)
    .where(and(eq(moneyDocs.type, 'founder_payout'), eq(moneyDocs.status, 'done'), eq(moneyDocs.profitMonth, month)))
    .groupBy(moneyDocs.counterpartyUserId);
  return new Map(rows.flatMap((r) => (r.userId ? [[r.userId, Number(r.paid)] as const] : [])));
}

/** «Осталось» учредителю: положительная доля минус выплаченное. Убыток и нулевая доля к выплате дают 0; меньше нуля — переплата,
 * то есть выплачено больше положительной доли (при убытке — всё выплаченное). */
export function profitLeft(share: Money, paid: Money): Money {
  return Math.max(share, 0) - paid;
}

export async function getProfitDistribution(ctx: Ctx, input: z.input<typeof schema>): Promise<Result<ProfitDistribution>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'founder.payout.create')) return err('FORBIDDEN');
  const { month } = parsed.data;
  const profit = await pnlTotal(ctx, monthPeriod(month));
  return withTx(async (tx) => {
    const set = await founderSharesFor(tx, month);
    const people = set
      ? await tx.select({ id: users.id, name: users.fullName }).from(users).where(inArray(users.id, set.shares.map((s) => s.userId))).orderBy(users.fullName)
      : await activeFounders(tx);
    const bpOf = new Map(set?.shares.map((s) => [s.userId, s.bp]) ?? []);
    const shares = splitProfit(profit, people.map((p) => (set ? (bpOf.get(p.id) ?? 0) : 1)));
    const paidOf = await paidByPerson(tx, month);
    const rows = people.map((p, i): ProfitRow => {
      const paid = paidOf.get(p.id) ?? 0;
      const pct = set ? (bpOf.get(p.id) ?? 0) / BP_PER_PCT : equalPct(people.length);
      return { userId: p.id, name: p.name, pct, share: shares[i], paid, left: profitLeft(shares[i], paid) };
    });
    const outsideIds = [...paidOf.keys()].filter((id) => !people.some((p) => p.id === id));
    const outsideRows = outsideIds.length === 0 ? [] : (await tx.select({ id: users.id, name: users.fullName }).from(users)
      .where(inArray(users.id, outsideIds)).orderBy(users.fullName, users.id)).map((u): OutsideRow => ({ userId: u.id, name: u.name, paid: paidOf.get(u.id) ?? 0 }));
    return ok<ProfitDistribution>({ month, profit, sharesDefault: !set, sharesFrom: set?.fromMonth ?? null, rows, outsideRows, sharesEdit: await sharesEdit(tx, month) });
  });
}
