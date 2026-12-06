// Регистрация модуля payroll: тревоги dead_soul (с кнопкой «Отключить сотрудника»), timesheet_not_closed и ежечасная проверка табелей.
import { and, eq, inArray } from 'drizzle-orm';
import { employees, locations } from '@/db/schema';
import { alertActionLabelKey, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { findClosedPeriod } from '@/domain/money/periods';
import { localDateIn, recordEntityEvent, registerJob, withTx, type Tx } from '@/domain/platform';
import type { SysCtx } from '@/domain/platform/types';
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
      await tx.update(employees).set({ status: 'dismissed', dismissedAt: ctx.now, dismissalReason: input.comment ?? 'dead_soul' }).where(eq(employees.id, employeeId));
      await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: employeeId, kind: 'disabled_by_alert', toStatus: 'dismissed', reason: input.comment ?? null });
    } });
  registerAlertType({ type: 'timesheet_not_closed', actions: [], fields: [field('month', 'text')] });
  registerSheetSources();
  registerJob('payroll.timesheetCheck', CHECK_MS, (sys) => withTx((tx) => runTimesheetCheck(tx, sys)).then(() => undefined));
}
