// Регистрация модуля payroll: тревоги dead_soul (с кнопкой «Отключить сотрудника»), timesheet_not_closed и ежечасная проверка табелей.
import { and, eq, inArray } from 'drizzle-orm';
import { alerts, employees, locations } from '@/db/schema';
import { alertActionLabelKey, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { findClosedPeriod } from '@/domain/money/periods';
import { localDateIn, registerJob, withTx, type Tx } from '@/domain/platform';
import type { SysCtx } from '@/domain/platform/types';
import { runHrDocumentsCheck } from './hr/check';
import { fail } from '@/domain/ledger/failure';
import { applyMvdMark, parseMvdDateInput } from './hr/mvd';
import { dismissEmployeeInternal } from './payouts/dismiss';
import { monthOf, previousMonth } from './shared';
import { registerSheetSources } from './sheet/sources';
import { employeesAssignedAt, scopeKeyOf } from './timesheet';

const CHECK_MS = 60 * 60_000;
/** Позиция числа месяца в строке даты `YYYY-MM-DD`: два знака с индекса 8 (`2026-12-«06»`). */
const DAY_OF_MONTH_INDEX = 8;
const DAY_OF_MONTH_LENGTH = 2;
const field = (key: string, format: AlertFieldDef['format']): AlertFieldDef => ({ key, labelKey: `payroll.alert.field.${key}`, format });

/** За прошлый месяц: после `timesheetCloseDay` не закрытый табель точки (или «Офиса») с сотрудниками — тревога гл. бухгалтеру. */
export async function runTimesheetCheck(tx: Tx, sys: SysCtx): Promise<number> {
  const settings = await getSettings();
  const today = localDateIn(sys.now, settings.timezone);
  if (Number(today.slice(DAY_OF_MONTH_INDEX, DAY_OF_MONTH_INDEX + DAY_OF_MONTH_LENGTH)) <= settings.thresholds.timesheetCloseDay) return 0;
  const month = previousMonth(monthOf(today));
  const places = await tx.select({ id: locations.id }).from(locations).where(and(eq(locations.isActive, true), inArray(locations.type, ['restaurant', 'market', 'warehouse', 'cex'])));
  let raised = 0;
  for (const locationId of [null, ...places.map((p) => p.id)]) {
    if ((await findClosedPeriod(tx, 'timesheet_month', scopeKeyOf(locationId), month)) !== null) continue;
    if ((await employeesAssignedAt(tx, locationId, month)).length === 0) continue;
    const r = await raise(tx, { type: 'timesheet_not_closed', dedupeKey: `timesheet_not_closed:${scopeKeyOf(locationId)}:${month}`, at: sys.now, locationId,
      data: { month } });
    if (r.created) raised += 1;
  }
  return raised;
}

export function register(): void {
  registerAlertType({ type: 'dead_soul',
    actions: [{ id: 'checked', labelKey: alertActionLabelKey('checked') }, { id: 'disable_employee', labelKey: alertActionLabelKey('disable_employee'), needsComment: true }],
    fields: [field('employee', 'text'), field('other', 'text'), { ...field('reason', 'text'), valueKeyPrefix: 'payroll.alert.reason' }, field('month', 'text')],
    onAction: async (tx, ctx, alert, actionId, input) => {
      if (actionId !== 'disable_employee') return;
      const employeeId = alert.data.employeeId as string | undefined;
      if (!employeeId) return;
      await dismissEmployeeInternal(tx, ctx, { employeeId, reason: 'dead_soul', comment: input.comment ?? null, idempotencyKey: `dead_soul:${alert.id}`,
        date: localDateIn(ctx.now, (await getSettings()).timezone) });
    } });
  registerAlertType({ type: 'timesheet_not_closed', actions: [], fields: [field('month', 'text')] });
  registerAlertType({ type: 'hr_document_due', actions: [{ id: 'done', labelKey: alertActionLabelKey('done') }],
    fields: [field('employee', 'text'), { ...field('kind', 'text'), valueKeyPrefix: 'payroll.alert.hrKind' }, field('date', 'text')] });
  // «Отметить отправку» (M-99): механизм действий тревоги не умеет ссылку, поэтому фактическую дату отправки действие спрашивает в поле комментария
  // (ГГГГ-ММ-ДД или ДД.ММ.ГГГГ); исправить её можно и в карточке сотрудника. Закрывает тревогу сама отметка.
  registerAlertType({ type: 'mvd_notice_overdue', actions: [{ id: 'mark_sent', labelKey: alertActionLabelKey('mark_sent'), needsComment: true }],
    fields: [field('employee', 'text'), field('date', 'text')],
    onAction: async (tx, ctx, alert, _actionId, input) => {
      // Вид тревоги без денежных полей: `alert.data` у этой роли урезан до объявленных полей, а нужен id сотрудника — читаем строку тревоги.
      const [row] = await tx.select({ data: alerts.data }).from(alerts).where(eq(alerts.id, alert.id));
      const employeeId = (row?.data as { employeeId?: string } | undefined)?.employeeId;
      if (!employeeId) return;
      const date = parseMvdDateInput(input.comment);
      if (!date) fail('VALIDATION', 'hr.err.mvdDateComment');
      const [employee] = await tx.select().from(employees).where(eq(employees.id, employeeId));
      if (employee) await applyMvdMark(tx, ctx, employee, date);
    } });
  registerSheetSources();
  registerJob('payroll.hrDocumentsCheck', CHECK_MS, (sys) => withTx((tx) => runHrDocumentsCheck(tx, sys)).then(() => undefined));
  registerJob('payroll.timesheetCheck', CHECK_MS, (sys) => withTx((tx) => runTimesheetCheck(tx, sys)).then(() => undefined));
}
