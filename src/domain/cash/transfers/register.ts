// Регистрация передач: тревога `manager_cash_held`, фоновая проверка «на руках», источники «Задач» money.confirm, money.approvals,
// cash.pickup_due, cash.handover_due. Правило счёта: `count` = длине `list`.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alerts, cashTransfers, dailyReports, locations, moneyDocs, shifts, users } from '@/db/schema';
import { autoClose, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { approvalState, approvalVacancy } from '@/domain/money';
import { localDateIn, registerJob, withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { isoAt, registerTaskSource, type TaskRow } from '@/domain/reports/tasks';
import { closeHeldIfCleared } from './held';
import { handoverStateOf } from './read';

const HOUR_MS = 3_600_000;
const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef => ({ key, labelKey: `transfers.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });

const rubles = (amount: number, symbol: string): string => `${(amount / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${symbol}`;

/** Подтвердить: управляющий — снятия у своей точки; гл. бухгалтер — акты приёма и пересчёты главной кассы. */
export async function confirmRows(ctx: Ctx): Promise<TaskRow[]> {
  const role = ctx.actor.role;
  const isChief = role === 'chief_accountant';
  const point = role === 'point_manager' ? ctx.actingLocationId ?? null : null;
  if (!isChief && !point) return [];
  const { currencySymbol } = await getSettings();
  return withTx(async (tx) => {
    const rows = await tx.select({ doc: moneyDocs }).from(moneyDocs).where(and(eq(moneyDocs.status, 'awaiting_counterparty'),
      isChief ? inArray(moneyDocs.type, ['cash_handover', 'main_cash_recount']) : and(eq(moneyDocs.type, 'cash_pickup'), eq(moneyDocs.locationId, point as Id)))).orderBy(desc(moneyDocs.createdAt));
    return rows.map(({ doc }) => ({ id: `money.confirm:${doc.id}`, titleKey: `transfers.task.confirm.${doc.type}`, titleValues: { number: doc.number, amount: rubles(doc.amount, currencySymbol) },
      href: isChief ? '/a/money/accounts?tab=main' : '/l/transfers', at: isoAt(doc.createdAt) }));
  });
}

/**
 * Утвердить: гл. бухгалтер — проверка; учредитель — утверждение и решение по недостаче; не свои предложения.
 * Гл. бухгалтера нет — шаг «проверил» за него проходит учредитель (правило одно — `approvalVacancy`), и задача о проверке приходит ему.
 */
export async function approvalRows(ctx: Ctx): Promise<TaskRow[]> {
  const role = ctx.actor.role;
  if (role !== 'chief_accountant' && role !== 'admin') return [];
  const { currencySymbol } = await getSettings();
  return withTx(async (tx) => {
    const out: TaskRow[] = [];
    const issues = await tx.select().from(moneyDocs).where(and(inArray(moneyDocs.type, ['main_cash_issue', 'manager_expense']), eq(moneyDocs.status, 'awaiting_approval'))).orderBy(desc(moneyDocs.createdAt));
    const states = await approvalState(tx, 'main_cash_issue', issues.map((d) => d.id));
    const { chiefVacant } = await approvalVacancy(tx, ctx.actor);
    for (const doc of issues) {
      const state = states.get(doc.id);
      const mine = role === 'chief_accountant' ? state?.next === 'check' : state?.next === 'approve' || state?.next === 'second_approve' || (chiefVacant && state?.next === 'check');
      if (!state || !mine || state.authorUserId === ctx.actor.userId) continue;
      out.push({ id: `money.approvals:${doc.id}`, titleKey: `transfers.task.approve.${doc.type}`, titleValues: { number: doc.number, amount: rubles(doc.amount, currencySymbol) },
        href: '/a/money/accounts?tab=main', at: isoAt(doc.createdAt) });
    }
    if (role === 'admin') {
      const shorts = await tx.select({ t: cashTransfers, number: moneyDocs.number }).from(cashTransfers).innerJoin(moneyDocs, eq(moneyDocs.id, cashTransfers.moneyDocId))
        .where(eq(cashTransfers.shortageStatus, 'pending'));
      for (const s of shorts) out.push({ id: `money.approvals:shortage:${s.t.id}`, titleKey: 'transfers.task.approve.shortage',
        titleValues: { number: s.number, amount: rubles(s.t.shortageAmount ?? 0, currencySymbol) }, href: '/a/money/accounts?tab=transfers', at: isoAt(s.t.createdAt) });
    }
    return out;
  });
}

/** Снять кассу: по обслуживаемой точке отчёт сдан, наличные после него не сняты. Сумма — пересчёт закрытия из отчёта, не книга. */
export async function pickupDueRows(ctx: Ctx): Promise<TaskRow[]> {
  const served = ctx.actor.role === 'cash_manager' ? ctx.actor.servedLocationIds ?? [] : [];
  if (served.length === 0) return [];
  return withTx(async (tx) => {
    const out: TaskRow[] = [];
    for (const locationId of served) {
      const [report] = await tx.select({ id: dailyReports.id, date: dailyReports.businessDate, at: dailyReports.submittedAt, name: locations.name }).from(dailyReports)
        .innerJoin(locations, eq(locations.id, dailyReports.locationId)).where(and(eq(dailyReports.locationId, locationId), inArray(dailyReports.status, ['submitted', 'checked', 'closed'])))
        .orderBy(desc(dailyReports.businessDate)).limit(1);
      if (!report?.at) continue;
      const [closing] = await tx.select({ count: shifts.closingCount }).from(shifts).where(and(eq(shifts.reportId, report.id), eq(shifts.status, 'submitted'))).orderBy(desc(shifts.openedAt)).limit(1);
      const [picked] = await tx.select({ n: sql<number>`count(*)` }).from(moneyDocs).where(and(eq(moneyDocs.type, 'cash_pickup'), eq(moneyDocs.locationId, locationId),
        inArray(moneyDocs.status, ['awaiting_counterparty', 'done']), sql`${moneyDocs.createdAt} >= ${report.at}`));
      if (!closing?.count || closing.count <= 0 || Number(picked.n) > 0) continue;
      out.push({ id: `cash.pickup_due:${locationId}:${report.date}`, titleKey: 'transfers.task.pickupDue', titleValues: { location: report.name },
        href: `/cash/transfers?location=${locationId}`, at: isoAt(report.at) });
    }
    return out;
  });
}

/** Сдать деньги: на руках выше лимита или без сдачи N дней — красным. */
export async function handoverDueRows(ctx: Ctx): Promise<TaskRow[]> {
  if (ctx.actor.role !== 'cash_manager') return [];
  const { currencySymbol } = await getSettings();
  return withTx(async (tx) => {
    const state = await handoverStateOf(tx, ctx.actor.userId, ctx.now);
    if (!state.due) return [];
    return [{ id: `cash.handover_due:${ctx.actor.userId}`, titleKey: 'transfers.task.handoverDue', titleValues: { amount: rubles(state.onHand, currencySymbol) },
      href: '/cash/transfers', at: state.heldSince ? isoAt(state.heldSince) : null, overdue: true }];
  });
}

/** Раз в час: у кого на руках выше лимита или без сдачи N дней — тревога `manager_cash_held`; после сдачи — закрывается. */
export async function managerCashCheck(sys: { now: Date }): Promise<void> {
  const settings = await getSettings();
  const date = localDateIn(sys.now, settings.timezone);
  await withTx(async (tx) => {
    const managers = await tx.select({ id: users.id, name: users.fullName }).from(users).where(and(eq(users.role, 'cash_manager'), eq(users.isActive, true)));
    for (const m of managers) {
      const state = await handoverStateOf(tx, m.id, sys.now);
      if (state.due) {
        await raise(tx, { type: 'manager_cash_held', dedupeKey: `manager_cash_held:${m.id}:${date}`, at: sys.now,
          data: { userId: m.id, manager: m.name, amount: state.onHand, days: state.heldDays } });
        continue;
      }
      await closeHeldIfCleared(tx, m.id, sys.now);
    }
  });
}

export function registerTransfers(): void {
  registerAlertType({ type: 'manager_cash_held', actions: [], fields: [field('manager', 'text'), field('userId', 'text'), field('amount', 'money', 'finance'), field('days', 'text')] });
  registerJob('cash.managerCashCheck', HOUR_MS, managerCashCheck);
  registerTaskSource({ id: 'money.confirm', workspaces: ['location', 'accounting', 'network'], group: 'do', list: confirmRows, count: async (ctx) => (await confirmRows(ctx)).length });
  registerTaskSource({ id: 'money.approvals', workspaces: ['accounting', 'network'], group: 'decide', list: approvalRows, count: async (ctx) => (await approvalRows(ctx)).length });
  registerTaskSource({ id: 'cash.pickup_due', workspaces: ['cash'], group: 'do', list: pickupDueRows, count: async (ctx) => (await pickupDueRows(ctx)).length });
  registerTaskSource({ id: 'cash.handover_due', workspaces: ['cash'], group: 'do', list: handoverDueRows, count: async (ctx) => (await handoverDueRows(ctx)).length });
}
