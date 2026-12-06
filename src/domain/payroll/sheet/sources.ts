// Источник «Задач» payroll.sheet: гл. бухгалтер — «Проверить ведомость», учредитель — «Утвердить ведомость»; обоим — шаг по корректировке выше порога (M.3.16, M-75).
import { inArray } from 'drizzle-orm';
import { employees, payrollSheets } from '@/db/schema';
import { listLocations } from '@/domain/catalog';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { isoAt, registerTaskSource, type TaskRow } from '@/domain/reports/tasks';
import { assignmentAt, assignmentsOf, businessToday, monthOf, previousMonth } from '../shared';
import { scopeKeyOf } from '../timesheet';
import { listPendingAdjustments } from './pending';

/** Строки «ждёт меня»: за прошлый месяц — черновики и проверенные; за текущий — проверенные. `count` выводится из `list`. */
export async function sheetTaskRows(ctx: Ctx): Promise<TaskRow[]> {
  const role = ctx.actor.role;
  if (role !== 'admin' && role !== 'chief_accountant') return [];
  const current = monthOf(await businessToday(ctx.now));
  const months = [previousMonth(current), current];
  const pending = await listPendingAdjustments(ctx);
  const adjustments: TaskRow[] = (pending.ok ? pending.data : []).filter((a) => a.canDecide).map((a) => ({
    id: `payroll.sheet:adjustment:${a.adjustmentId}:${a.step}`, titleKey: `payroll.sheet.task.adjust${a.step === 'check' ? 'Check' : 'Approve'}`,
    titleValues: { employee: a.fullName, month: a.month }, href: `/a/payroll?tab=check&month=${a.month}`, at: isoAt(ctx.now) }));
  const located = await listLocations(ctx, {});
  const names = new Map((located.ok ? located.data : []).map((l) => [l.id, l.name]));
  return withTx(async (tx) => {
    const people = await tx.select({ id: employees.id }).from(employees).where(inArray(employees.status, ['active']));
    const assigned = await assignmentsOf(tx, people.map((p) => p.id));
    const sheets = await tx.select().from(payrollSheets).where(inArray(payrollSheets.month, months));
    const out: TaskRow[] = [];
    for (const month of months) {
      const scopes = new Set<Id | null>();
      for (const p of people) { const at = assignmentAt(assigned.get(p.id) ?? [], month); if (at) scopes.add(at.locationId); }
      for (const locationId of scopes) {
        const status = sheets.find((s) => s.scopeKey === scopeKeyOf(locationId) && s.month === month)?.status ?? 'draft';
        const wantsCheck = role === 'chief_accountant' && status === 'draft' && month !== current;
        const wantsApprove = role === 'admin' && status === 'checked';
        if (!wantsCheck && !wantsApprove) continue;
        const kind = wantsCheck ? 'check' : 'approve';
        out.push({ id: `payroll.sheet:${scopeKeyOf(locationId)}:${month}:${kind}`, titleKey: `payroll.sheet.task.${kind}${locationId ? '' : 'Office'}`,
          titleValues: { month, place: locationId ? names.get(locationId) ?? '' : '' }, href: `/a/payroll?tab=sheet&month=${month}`, at: isoAt(ctx.now) });
      }
    }
    return [...out, ...adjustments];
  });
}

export function registerSheetSources(): void {
  registerTaskSource({ id: 'payroll.sheet', workspaces: ['accounting', 'network'], group: 'decide', list: sheetTaskRows, count: async (ctx) => (await sheetTaskRows(ctx)).length });
}
