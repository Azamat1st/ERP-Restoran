// Регистрация подотчёта: тревога `advance_overdue`, проверка «не закрыт за срок» и источник «Задач» `payables.advance`.
import { and, eq, inArray, isNotNull, lt } from 'drizzle-orm';
import { advances, moneyDocs, users } from '@/db/schema';
import { alertActionLabelKey, autoClose, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { localDateIn, registerJob, withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { isoAt, registerTaskSource, type TaskRow } from '@/domain/reports/tasks';
import { advanceBalanceOf, advanceLimitOf } from './balance';

const HOUR_MS = 3_600_000;
const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef => ({ key, labelKey: `advances.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });
const rubles = (amount: number, symbol: string): string => `${(amount / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${symbol}`;

/** Закупщику: «Получил» и «Отчитаться»; гл. бухгалтеру и учредителю — утвердить выдачу и проверить. `count` = длине `list`. */
export async function advanceRows(ctx: Ctx): Promise<TaskRow[]> {
  const role = ctx.actor.role;
  const { currencySymbol, thresholds } = await getSettings();
  return withTx(async (tx) => {
    if (role === 'purchaser') {
      const mine = await tx.select().from(advances).where(and(eq(advances.purchaserUserId, ctx.actor.userId), inArray(advances.status, ['issued', 'received'])));
      const out: TaskRow[] = [];
      for (const a of mine) {
        if (a.status === 'issued') {
          const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, a.moneyDocId));
          if (doc?.status === 'approved') out.push({ id: `payables.advance:receive:${a.id}`, titleKey: 'advances.task.receive', titleValues: { amount: rubles(a.amount, currencySymbol) }, href: '/p/advance', at: isoAt(a.issuedAt) });
          continue;
        }
        const due = new Date((a.receivedAt ?? a.issuedAt).getTime() + thresholds.advanceReportHours * HOUR_MS);
        out.push({ id: `payables.advance:report:${a.id}`, titleKey: 'advances.task.report', titleValues: { balance: rubles(await advanceBalanceOf(tx, a.purchaserUserId), currencySymbol) },
          href: '/p/advance', at: isoAt(a.receivedAt ?? a.issuedAt), dueAt: due.toISOString(), overdue: ctx.now.getTime() > due.getTime() });
      }
      return out;
    }
    if (role !== 'chief_accountant' && role !== 'admin') return [];
    const rows = await tx.select({ a: advances, name: users.fullName }).from(advances).innerJoin(users, eq(users.id, advances.purchaserUserId))
      .where(inArray(advances.status, ['issued', 'reported', 'checked']));
    const out: TaskRow[] = [];
    for (const { a, name } of rows) {
      const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, a.status === 'checked' && a.compensationDocId ? a.compensationDocId : a.moneyDocId));
      if (a.status === 'reported' && role === 'chief_accountant') out.push({ id: `payables.advance:check:${a.id}`, titleKey: 'advances.task.check', titleValues: { name }, href: '/a/money/advances', at: isoAt(a.reportedAt ?? a.issuedAt) });
      else if (doc?.status === 'awaiting_approval') out.push({ id: `payables.advance:approve:${a.id}`, titleKey: 'advances.task.approve', titleValues: { name, amount: rubles(a.amount, currencySymbol) }, href: '/a/money/advances', at: isoAt(a.issuedAt) });
    }
    return out;
  });
}

/** Подотчёт не закрыт за `advanceReportHours` после «Получил» или остаток выше лимита — тревога гл. бухгалтеру; закрытый — тревога закрывается сама. */
export async function checkAdvancesOverdue(now: Date): Promise<number> {
  const settings = await getSettings();
  return withTx(async (tx) => {
    const sys = { now };
    const open = await tx.select().from(advances).where(and(inArray(advances.status, ['received', 'reported']), isNotNull(advances.receivedAt), lt(advances.receivedAt, new Date(now.getTime() - settings.thresholds.advanceReportHours * HOUR_MS))));
    for (const a of open) {
      const [purchaser] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, a.purchaserUserId));
      await raise(tx, { type: 'advance_overdue', dedupeKey: `advance_overdue:${a.id}`, at: sys.now, responsibleUserId: a.purchaserUserId,
        data: { purchaser: purchaser?.name ?? '', purchaserUserId: a.purchaserUserId, amount: a.amount, balance: await advanceBalanceOf(tx, a.purchaserUserId),
          limit: await advanceLimitOf(tx, a.purchaserUserId), receivedOn: localDateIn(a.receivedAt as Date, settings.timezone) } });
    }
    const closed = await tx.select({ id: advances.id }).from(advances).where(eq(advances.status, 'closed'));
    for (const c of closed) await autoClose(tx, { dedupeKey: `advance_overdue:${c.id}`, reasonKey: 'advances.alert.closed', at: now });
    return open.length;
  });
}

export function registerAdvances(): void {
  registerAlertType({ type: 'advance_overdue',
    actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask_purchaser', labelKey: alertActionLabelKey('ask_purchaser'), isAsk: true }],
    fields: [field('purchaser', 'text'), field('receivedOn', 'text'), field('amount', 'money', 'finance'), field('balance', 'money', 'finance'), field('limit', 'money', 'finance')] });
  registerTaskSource({ id: 'payables.advance', workspaces: ['purchasing', 'accounting', 'network'], group: 'do', list: advanceRows, count: async (ctx) => (await advanceRows(ctx)).length });
  registerJob('payables.advanceOverdueCheck', HOUR_MS, (sys) => checkAdvancesOverdue(sys.now));
}
