// Регистрация модуля cash: виды тревог смены и источник «Задач» `cash.report_due`.
import { and, eq, inArray } from 'drizzle-orm';
import { dailyReports } from '@/db/schema';
import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { fail } from '@/domain/ledger/failure';
import { addEmployeeDebtInternal } from '@/domain/payroll';
import { localDateIn, withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { isoAt, registerTaskSource, type TaskRow } from '@/domain/reports/tasks';
import { addDays, reportDeadline } from './dates';
import { decideShortageInternal } from './shortage';
import { loadPoint } from './shared';
import { decideTransferShortageInternal } from './transfers/mainCash';
import { registerControl } from './control/register';
import { registerTransfers } from './transfers/register';

// у «Проверки» (`auditId`) решать нечего: недостача — не смены и не акта приёма
const transferShortageOrShift = (alert: { data: Record<string, unknown> }): boolean => !alert.data.auditId && (!alert.data.transferId || alert.data.shortage === true);
const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef => ({ key, labelKey: `cash.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });
const money = (key: string) => field(key, 'money', 'finance');

/** «Сдать отчёт дня»: вчера и сегодня точки, пока отчёт не сдан; красным — после срока. Одно SQL-условие, `count` = длине `list`. */
export async function reportDueRows(ctx: Ctx): Promise<TaskRow[]> {
  const locationId = ctx.actingLocationId;
  if (!locationId) return [];
  const settings = await getSettings();
  const today = localDateIn(ctx.now, settings.timezone);
  const dates = [addDays(today, -1), today];
  return withTx(async (tx) => {
    if (!(await loadPoint(tx, locationId))) return [];
    const done = await tx.select({ date: dailyReports.businessDate }).from(dailyReports)
      .where(and(eq(dailyReports.locationId, locationId), inArray(dailyReports.businessDate, dates), inArray(dailyReports.status, ['submitted', 'checked', 'closed'])));
    return dates.filter((d) => !done.some((r) => r.date === d)).map((date) => {
      const deadline = reportDeadline(date, settings.timezone, settings.thresholds.reportDeadlineMinutes);
      return { id: `cash.report_due:${locationId}:${date}`, titleKey: 'cash.task.reportDue', titleValues: { date }, href: `/l/report?date=${date}`, at: isoAt(deadline),
        overdue: ctx.now.getTime() > deadline.getTime() };
    });
  });
}

export function register(): void {
  registerTransfers();
  registerControl();
  registerAlertType({ type: 'shift_gap', actions: [{ id: 'explanation_accepted', labelKey: alertActionLabelKey('explanation_accepted') },
    { id: 'ask_manager', labelKey: alertActionLabelKey('ask_manager'), isAsk: true }],
  fields: [field('location', 'text'), field('date', 'text'), { ...field('kind', 'text'), valueKeyPrefix: 'cash.shiftKind' }, money('expected'), money('counted'), money('diff'), field('linesChangedAfterCount', 'text')] });
  registerAlertType({ type: 'cash_refund', actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask_manager', labelKey: alertActionLabelKey('ask_manager'), isAsk: true }],
    fields: [field('location', 'text'), field('date', 'text'), money('amount'), field('reason', 'text')] });
  registerAlertType({ type: 'cash_discrepancy',
    // у расхождений снятия и пересчёта нечего списывать или удерживать: решение — только у недостачи по акту приёма (`shortage`) и у смен
    actions: [{ id: 'write_off', labelKey: alertActionLabelKey('write_off'), availableWhen: transferShortageOrShift }, { id: 'deduct', labelKey: alertActionLabelKey('deduct'), availableWhen: transferShortageOrShift }],
    fields: [field('location', 'text'), field('date', 'text'), { ...field('kind', 'text'), valueKeyPrefix: 'cash.shiftKind' }, money('amount'), field('comment', 'text'), field('linesChangedAfterCount', 'text'), field('auditId', 'text')],
    onAction: async (tx, ctx, alert, actionId) => {
      if (alert.data.auditId) fail('CONFLICT', 'cashctl.err.auditNoDecision');
      const transferId = alert.data.transferId as string | undefined;
      if (transferId && (actionId === 'deduct' || actionId === 'write_off')) {
        // отказ вместо тихого закрытия: тревога остаётся открытой, если решать нечего или уже решено
        if (!(await decideTransferShortageInternal(tx, ctx, { transferId, decision: actionId }))) fail('CONFLICT', 'transfers.err.shortageDecided');
        return;
      }
      const shiftId = alert.data.shiftId as string | undefined;
      if (!shiftId || (actionId !== 'deduct' && actionId !== 'write_off')) return;
      await decideShortageInternal(tx, ctx, { shiftId, decision: actionId });
    } });
  registerAlertType({ type: 'payroll_advance_over_limit',
    actions: [{ id: 'approved', labelKey: alertActionLabelKey('approved') }, { id: 'deduct', labelKey: alertActionLabelKey('deduct') }],
    fields: [field('location', 'text'), field('date', 'text'), field('employee', 'text'), field('employeeId', 'text'), field('month', 'text'), money('amount'), money('total'), money('limit'),
      money('expected'), money('overAmount')],
    onAction: async (tx, ctx, alert, actionId) => {
      const employeeId = alert.data.employeeId as string | undefined;
      const overAmount = alert.data.overAmount as number | undefined;
      if (actionId !== 'deduct' || !employeeId || !overAmount) return;
      await addEmployeeDebtInternal(tx, ctx, { employeeId, kind: 'overpayment', amount: overAmount, idempotencyKey: `advance_over_limit:${alert.id}`, comment: null });
    } });
  registerTaskSource({ id: 'cash.report_due', workspaces: ['location'], group: 'do', list: reportDueRows, count: async (ctx) => (await reportDueRows(ctx)).length });
}
