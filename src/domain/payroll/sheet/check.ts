// «Проверка месяца» (M-78, M-81): статус ведомости по точкам и что мешает проверить и утвердить.
import { and, eq, isNull, lt } from 'drizzle-orm';
import { payrollAdjustments, payrollPayouts, payrollSheets } from '@/db/schema';
import { findClosedPeriod } from '@/domain/money/periods';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { isMonth } from '../shared';
import { scopeKeyOf } from '../timesheet';
import { loadFullRows } from './load';
import { driftSince } from './status';
import type { SheetStatus } from './types';

/** Выплата без отметки «подпись получена» старше этого срока попадает в проверку (M-81). */
export const UNSIGNED_PAYOUT_DAYS = 3;
const DAY_MS = 86_400_000;

export const MONTH_BLOCKERS = ['timesheet_open', 'pending_adjustments', 'incomplete_rates', 'unsigned_payouts', 'changed_since_check'] as const;
export type MonthBlocker = (typeof MONTH_BLOCKERS)[number];
export type MonthCheckRow = { locationId: Id | null; status: SheetStatus; revision: number; employees: number; blockers: { code: MonthBlocker; count: number }[] };

/** Проверка месяца по точкам: только гл. бухгалтер и учредитель. */
export async function getMonthCheck(ctx: Ctx, month: string): Promise<Result<MonthCheckRow[]>> {
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return err('FORBIDDEN');
  if (!isMonth(month)) return err('VALIDATION', 'errors.field.invalid');
  return withTx(async (tx) => {
    const rows = await loadFullRows(tx, month);
    const places = [...new Set(rows.map((r) => r.locationId))];
    const sheets = await tx.select().from(payrollSheets).where(eq(payrollSheets.month, month));
    const pending = await tx.select().from(payrollAdjustments).where(and(eq(payrollAdjustments.month, month), eq(payrollAdjustments.status, 'pending')));
    const unsigned = await tx.select({ employeeId: payrollPayouts.employeeId }).from(payrollPayouts).where(and(eq(payrollPayouts.month, month), eq(payrollPayouts.status, 'active'),
      isNull(payrollPayouts.signatureReceivedAt), lt(payrollPayouts.createdAt, new Date(ctx.now.getTime() - UNSIGNED_PAYOUT_DAYS * DAY_MS))));
    const out: MonthCheckRow[] = [];
    for (const locationId of places) {
      const mine = rows.filter((r) => r.locationId === locationId);
      const ids = new Set(mine.map((r) => r.employeeId));
      const sheet = sheets.find((x) => x.scopeKey === scopeKeyOf(locationId));
      const counts: Record<MonthBlocker, number> = {
        timesheet_open: (await findClosedPeriod(tx, 'timesheet_month', scopeKeyOf(locationId), month)) === null ? 1 : 0,
        pending_adjustments: pending.filter((a) => ids.has(a.employeeId)).length,
        incomplete_rates: mine.filter((r) => r.incomplete).length,
        unsigned_payouts: unsigned.filter((u) => ids.has(u.employeeId)).length,
        changed_since_check: sheet && sheet.status !== 'draft' && (await driftSince(tx, sheet, mine)) ? 1 : 0,
      };
      out.push({ locationId, status: (sheet?.status ?? 'draft') as SheetStatus, revision: sheet?.currentRevision ?? 0, employees: mine.length,
        blockers: MONTH_BLOCKERS.filter((c) => counts[c] > 0).map((code) => ({ code, count: counts[code] })) });
    }
    return ok(out);
  });
}
