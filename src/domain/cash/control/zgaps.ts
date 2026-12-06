// Z-контроль (M-23): пропуск номера Z и разрыв нарастающего итога по каждой ККТ — тревога `z_report_gap`. Зовётся при сдаче, правке и «Проверен».
import { and, eq, inArray, sql } from 'drizzle-orm';
import { cashRegisters, dailyReports, locations, shiftLines, shifts, zReports } from '@/db/schema';
import { raise } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';

/** Что не так с Z: номер перепрыгнул (`number`) или итог вырос меньше, чем наличные смены (`cumulative`). */
export type ZGapKind = 'number' | 'cumulative';

/**
 * Сравнивает Z смены (действующая ревизия) с предыдущим Z той же ККТ. Предыдущий — ближайший по времени записи Z с номером.
 * Без номера или без прежнего Z сравнивать не с чем — молчим. Ключ тревоги — по ККТ и номеру, повтор не плодит дублей.
 */
export async function scanZGaps(tx: Tx, sys: { now: Date }, shiftId: Id): Promise<number> {
  const [shift] = await tx.select({ revision: shifts.currentRevision, reportId: shifts.reportId }).from(shifts).where(eq(shifts.id, shiftId));
  if (!shift) return 0;
  const [report] = await tx.select({ locationId: dailyReports.locationId, date: dailyReports.businessDate, name: locations.name }).from(dailyReports)
    .innerJoin(locations, eq(locations.id, dailyReports.locationId)).where(eq(dailyReports.id, shift.reportId));
  const current = await tx.select().from(zReports).where(and(eq(zReports.shiftId, shiftId), eq(zReports.revision, shift.revision)));
  let raised = 0;
  for (const z of current) {
    if (z.zNumber === null) continue;
    const prev = await tx.execute<{ z_number: number; cumulative_total: string | null }>(sql`
      SELECT zr.z_number, zr.cumulative_total FROM z_reports zr JOIN shifts zs ON zs.id = zr.shift_id AND zr.revision = zs.current_revision
      WHERE zr.cash_register_id = ${z.cashRegisterId} AND zr.shift_id <> ${shiftId} AND zr.z_number IS NOT NULL AND zr.created_at <= ${z.createdAt}
      ORDER BY zr.z_number DESC LIMIT 1`);
    const before = prev.rows[0];
    if (!before) continue;
    const [cash] = await tx.select({ sum: sql<string>`coalesce(sum(${shiftLines.amount}), 0)` }).from(shiftLines)
      .where(and(eq(shiftLines.shiftId, shiftId), eq(shiftLines.revision, shift.revision), eq(shiftLines.kind, 'revenue_cash'), eq(shiftLines.cashRegisterId, z.cashRegisterId)));
    const numberGap = z.zNumber > before.z_number + 1;
    const cumulativeGap = z.cumulativeTotal !== null && before.cumulative_total !== null && z.cumulativeTotal - Number(before.cumulative_total) < Number(cash.sum);
    if (!numberGap && !cumulativeGap) continue;
    const [register] = await tx.select({ name: cashRegisters.name }).from(cashRegisters).where(inArray(cashRegisters.id, [z.cashRegisterId]));
    await raise(tx, { type: 'z_report_gap', dedupeKey: `z_report_gap:${z.cashRegisterId}:${z.zNumber}`, at: sys.now, locationId: report.locationId,
      data: { location: report.name, date: report.date, register: register?.name ?? '', zNumber: z.zNumber, previousZ: before.z_number, gap: (numberGap ? 'number' : 'cumulative') satisfies ZGapKind } });
    raised += 1;
  }
  return raised;
}
