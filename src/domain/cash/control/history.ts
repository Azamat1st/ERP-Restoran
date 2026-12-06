// История отчёта дня: проверка, просьбы о правке и ревизии с прежними суммами — для карточки отчёта.
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { approvals, dailyReportEvents, dailyReports, users } from '@/db/schema';
import { approvalState } from '@/domain/money';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { canRead } from '../shared';

export type ReportEvent = { id: Id; kind: 'checked' | 'fix_requested' | 'revised'; revision: number | null; reason: string | null; by: string; at: Date;
  /** Прежние ожидаемая и разница у ревизии: «прежние суммы — в истории». */
  before: { expected: Money | null; diff: Money | null } | null };

/** События отчёта дня по времени. Читает тот, кто видит отчёт (`canRead`); чужое — «Не найдено». */
export async function listReportEvents(ctx: Ctx, input: { reportId: string }): Promise<Result<ReportEvent[]>> {
  return withTx(async (tx) => {
    const [report] = await tx.select({ locationId: dailyReports.locationId }).from(dailyReports).where(eq(dailyReports.id, input.reportId));
    if (!report || !canRead(ctx, report.locationId)) return err('NOT_FOUND');
    const rows = await tx.select({ e: dailyReportEvents, by: users.fullName }).from(dailyReportEvents).innerJoin(users, eq(users.id, dailyReportEvents.actorUserId))
      .where(eq(dailyReportEvents.reportId, input.reportId)).orderBy(asc(dailyReportEvents.at));
    return ok(rows.map(({ e, by }) => {
      const before = (e.data as { before?: { expected: Money | null; diff: Money | null } } | null)?.before;
      return { id: e.id, kind: e.kind, revision: e.revision, reason: e.reason, by, at: e.at, before: before ? { expected: before.expected, diff: before.diff } : null };
    }));
  });
}

export type ClosedEditInfo = { requestId: Id; state: 'pending' | 'approved' | 'rejected'; reason: string | null; by: string; at: Date };

/** Последняя просьба править закрытый отчёт (день точки) и её состояние — для кнопок «Попросить правку», «Разрешить / Отказать» и «Исправить». */
export async function getClosedEditRequest(ctx: Ctx, input: { reportId: string }): Promise<Result<ClosedEditInfo | null>> {
  return withTx(async (tx) => {
    const [report] = await tx.select({ locationId: dailyReports.locationId, businessDate: dailyReports.businessDate }).from(dailyReports).where(eq(dailyReports.id, input.reportId));
    if (!report || !canRead(ctx, report.locationId)) return err('NOT_FOUND');
    const [row] = await tx.select({ a: approvals, by: users.fullName }).from(approvals).innerJoin(users, eq(users.id, approvals.actorUserId))
      .where(and(eq(approvals.subject, 'closed_period_edit'), eq(approvals.kind, 'request'), sql`${approvals.data}->>'kind' = 'day'`,
        sql`${approvals.data}->>'scopeKey' = ${report.locationId}`, sql`${approvals.data}->>'periodKey' = ${report.businessDate}`)).orderBy(desc(approvals.id)).limit(1);
    if (!row) return ok(null);
    const state = (await approvalState(tx, 'closed_period_edit', [row.a.subjectId])).get(row.a.subjectId);
    const status = state?.rejected ? 'rejected' : state?.complete ? 'approved' : 'pending';
    return ok({ requestId: row.a.subjectId, state: status, reason: (row.a.data as { reason?: string } | null)?.reason ?? null, by: row.by, at: row.a.at });
  });
}
