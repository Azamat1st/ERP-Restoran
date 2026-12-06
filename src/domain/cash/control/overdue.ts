// Срок отчёта дня (M-22): тревога `report_overdue` после 10:00 по поясу бизнеса и источники «Задач» гл. бухгалтера и управляющего.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { dailyReports, locations } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { localDateIn, withTx } from '@/domain/platform';
import type { Ctx, Id, LocalDate } from '@/domain/platform/types';
import { isoAt, type TaskRow } from '@/domain/reports/tasks';
import { addDays, reportDeadline } from '../dates';
import { POINT_TYPES } from '../shared';

/** Сколько прошедших суток проверяет фоновая задача: дальше — уже не «опоздание», а пропуск, его видно в журнале. */
const LOOKBACK_DAYS = 3;
const SUBMITTED = ['submitted', 'checked', 'closed'] as const;
export const overdueKey = (locationId: Id, date: LocalDate): string => `report_overdue:${locationId}:${date}`;

/** Раз в несколько минут: точка без сданного отчёта после срока — тревога учредителям; сданный — закрывает тревогу сам. */
export async function reportOverdueCheck(sys: { now: Date }): Promise<void> {
  const settings = await getSettings();
  const today = localDateIn(sys.now, settings.timezone);
  await withTx(async (tx) => {
    const points = await tx.select({ id: locations.id, name: locations.name, createdAt: locations.createdAt, type: locations.type }).from(locations).where(eq(locations.isActive, true));
    for (const point of points.filter((p) => POINT_TYPES.includes(p.type))) {
      for (let back = 1; back <= LOOKBACK_DAYS; back += 1) {
        const date = addDays(today, -back);
        const deadline = reportDeadline(date, settings.timezone, settings.thresholds.reportDeadlineMinutes);
        if (sys.now.getTime() <= deadline.getTime() || point.createdAt.getTime() > deadline.getTime()) continue;
        const [done] = await tx.select({ id: dailyReports.id }).from(dailyReports).where(and(eq(dailyReports.locationId, point.id), eq(dailyReports.businessDate, date), inArray(dailyReports.status, [...SUBMITTED])));
        if (done) await autoClose(tx, { dedupeKey: overdueKey(point.id, date), reasonKey: 'cashctl.alert.submitted', at: sys.now });
        else await raise(tx, { type: 'report_overdue', dedupeKey: overdueKey(point.id, date), at: sys.now, locationId: point.id, data: { location: point.name, date } });
      }
    }
  });
}

/** «Проверить отчёт дня» — гл. бухгалтеру: сданные, но не проверенные отчёты, свежие первыми. `count` = длине `list`. */
export async function reportCheckRows(ctx: Ctx): Promise<TaskRow[]> {
  if (ctx.actor.role !== 'chief_accountant') return [];
  return withTx(async (tx) => {
    const rows = await tx.select({ id: dailyReports.id, date: dailyReports.businessDate, at: dailyReports.submittedAt, name: locations.name }).from(dailyReports)
      .innerJoin(locations, eq(locations.id, dailyReports.locationId)).where(eq(dailyReports.status, 'submitted')).orderBy(desc(dailyReports.businessDate), locations.name).limit(200);
    return rows.map((r) => ({ id: `cash.report_check:${r.id}`, titleKey: 'cashctl.task.reportCheck', titleValues: { location: r.name, date: r.date }, href: `/money/report/${r.id}`, at: r.at ? isoAt(r.at) : null }));
  });
}

/** «Исправить отчёт» — управляющему: гл. бухгалтер попросил правку, и новой ревизии с тех пор нет. */
export async function reportFixRows(ctx: Ctx): Promise<TaskRow[]> {
  const locationId = ctx.actingLocationId;
  if (!locationId) return [];
  return withTx(async (tx) => {
    const rows = await tx.execute<{ id: string; date: string; reason: string | null; at: Date }>(sql`
      SELECT dr.id, dr.business_date::text AS date, fx.reason, fx.at FROM daily_reports dr
      JOIN LATERAL (SELECT e.reason, e.at FROM daily_report_events e WHERE e.report_id = dr.id AND e.kind = 'fix_requested' ORDER BY e.at DESC LIMIT 1) fx ON true
      WHERE dr.location_id = ${locationId} AND dr.status IN ('submitted', 'checked')
        AND NOT EXISTS (SELECT 1 FROM daily_report_events r WHERE r.report_id = dr.id AND r.kind = 'revised' AND r.at > fx.at)
      ORDER BY fx.at DESC`);
    return rows.rows.map((r) => ({ id: `cash.report_fix:${r.id}`, titleKey: 'cashctl.task.reportFix', titleValues: { date: r.date, comment: r.reason ?? '' }, href: `/money/report/${r.id}`,
      at: isoAt(new Date(r.at)), overdue: true }));
  });
}

