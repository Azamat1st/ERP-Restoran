// Недельная выписка: ждёт ли счёт загрузки. Источник «Задач» `bank.statement_due` (бух. по ИП) и тревога `statement_missing` (гл. бухгалтер).
import { and, eq, like, max, sql } from 'drizzle-orm';
import { alerts, bankAccounts, bankStatements, legalEntities } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { addDays, reportDeadline } from '@/domain/cash/dates';
import { localDateIn, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { isoAt, type TaskRow } from '@/domain/reports/tasks';
import { canWorkBank } from './access';

const WEEK_DAYS = 7;
export const missingKey = (accountId: Id, weekStart: string) => `statement_missing:${accountId}:${weekStart}`;

/** Прошедшая неделя (пн – вс) по местной дате бизнеса: выписка должна закрывать её конец. */
export function lastWeekOf(today: string): { weekStart: string; weekEnd: string } {
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % WEEK_DAYS;
  const weekStart = addDays(today, -sinceMonday - WEEK_DAYS);
  return { weekStart, weekEnd: addDays(weekStart, WEEK_DAYS - 1) };
}

type DueAccount = { accountId: Id; legalEntityId: Id; entity: string; bank: string; number: string; weekStart: string; weekEnd: string; deadline: Date };

/** Активные счета, у которых нет выписки до конца прошедшей недели. */
async function dueAccounts(tx: Tx, now: Date): Promise<DueAccount[]> {
  const settings = await getSettings();
  const { weekStart, weekEnd } = lastWeekOf(localDateIn(now, settings.timezone));
  const rows = await tx.select({ id: bankAccounts.id, le: bankAccounts.legalEntityId, entity: legalEntities.name, bank: bankAccounts.bank, number: bankAccounts.accountNumber,
    last: max(bankStatements.periodTo) }).from(bankAccounts)
    .innerJoin(legalEntities, eq(legalEntities.id, bankAccounts.legalEntityId)).leftJoin(bankStatements, eq(bankStatements.bankAccountId, bankAccounts.id))
    .where(eq(bankAccounts.isActive, true)).groupBy(bankAccounts.id, legalEntities.name);
  const deadline = reportDeadline(addDays(weekEnd, 1), settings.timezone, 0);
  return rows.filter((r) => !r.last || r.last < weekEnd).map((r) => ({ accountId: r.id, legalEntityId: r.le, entity: r.entity, bank: r.bank, number: r.number, weekStart, weekEnd, deadline }));
}

const monthName = (iso: string) => iso.slice(8, 10) + '.' + iso.slice(5, 7);

/** «Загрузить выписку»: бух. по ИП — свои счета; красным — после срока. Одно условие, `count` = длине `list`. */
export async function statementDueRows(ctx: Ctx): Promise<TaskRow[]> {
  if (ctx.actor.role !== 'ip_accountant') return [];
  const due = await withTx((tx) => dueAccounts(tx, ctx.now));
  return due.filter((d) => canWorkBank(ctx.actor, d.legalEntityId)).map((d) => ({ id: `bank.statement_due:${d.accountId}:${d.weekStart}`, titleKey: 'bank.task.statementDue',
    titleValues: { entity: d.entity, bank: d.bank, last4: d.number.slice(-4), period: `${monthName(d.weekStart)} – ${monthName(d.weekEnd)}` }, href: '/ip/accounts', at: isoAt(d.deadline),
    dueAt: isoAt(d.deadline), overdue: ctx.now.getTime() > d.deadline.getTime() }));
}

/** Закрывает тревоги «нет выписки», которые загруженная выписка уже покрывает (конец периода не раньше конца недели). */
export async function closeCoveredStatementAlerts(tx: Tx, sys: { now: Date }, accountId: Id): Promise<void> {
  const [{ last }] = await tx.select({ last: max(bankStatements.periodTo) }).from(bankStatements).where(eq(bankStatements.bankAccountId, accountId));
  if (!last) return;
  const open = await tx.select({ key: alerts.dedupeKey }).from(alerts)
    .where(and(like(alerts.dedupeKey, `statement_missing:${accountId}:%`), sql`${alerts.status} in ('open', 'waiting_explanation')`));
  for (const { key } of open) {
    const weekStart = key.split(':')[2];
    if (last >= addDays(weekStart, WEEK_DAYS - 1)) await autoClose(tx, { dedupeKey: key, reasonKey: 'bank.alert.statementLoaded', at: sys.now });
  }
}

/** Раз в час: после срока по счёту без выписки за неделю — тревога гл. бухгалтеру; загрузка гасит. */
export async function statementMissingCheck(sys: { now: Date }): Promise<void> {
  await withTx(async (tx) => {
    for (const d of await dueAccounts(tx, sys.now)) {
      if (sys.now.getTime() <= d.deadline.getTime()) continue;
      await raise(tx, { type: 'statement_missing', dedupeKey: missingKey(d.accountId, d.weekStart), at: sys.now,
        data: { entity: d.entity, account: `${d.bank} ··${d.number.slice(-4)}`, period: `${d.weekStart} — ${d.weekEnd}` } });
    }
    const accounts = await tx.select({ id: bankAccounts.id }).from(bankAccounts);
    for (const a of accounts) await closeCoveredStatementAlerts(tx, sys, a.id);
  });
}
