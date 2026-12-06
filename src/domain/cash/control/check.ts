// Контроль отчёта дня гл. бухгалтером (M-23): «Проверен», «Попросить правку» (возврат управляющему), просьба учредителю по закрытому.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { dailyReportEvents, dailyReports, shifts } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure } from '@/domain/ledger/failure';
import { requestClosedEdit } from '@/domain/money';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { scanZGaps } from './zgaps';

const uuid = z.uuid('errors.field.invalid');
const reasonSchema = z.string().trim().min(3, 'cashctl.err.reasonShort').max(500);

async function lockReport(tx: Parameters<Parameters<typeof withTx>[0]>[0], reportId: Id) {
  const [row] = await tx.select().from(dailyReports).where(eq(dailyReports.id, reportId)).for('update');
  return row ?? null;
}

/** «Проверен»: гл. бухгалтер (и учредитель) ставит отметку на сданный отчёт; повтор безвреден. Заодно Z сверяются с прошлыми. */
export async function checkDailyReport(ctx: Ctx, input: { reportId: string }): Promise<Result<{ status: 'checked' }>> {
  if (!uuid.safeParse(input.reportId).success) return err('NOT_FOUND');
  if (!can(ctx.actor, 'cash.report.check')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const report = await lockReport(tx, input.reportId);
    if (!report) return err('NOT_FOUND');
    if (report.status === 'checked') return ok({ status: 'checked' as const });
    if (report.status !== 'submitted') return err('CONFLICT', 'cashctl.err.notSubmitted');
    await tx.update(dailyReports).set({ status: 'checked', checkedAt: ctx.now, checkedBy: ctx.actor.userId }).where(eq(dailyReports.id, report.id));
    await tx.insert(dailyReportEvents).values({ reportId: report.id, kind: 'checked', actorUserId: ctx.actor.userId, at: ctx.now });
    for (const s of await tx.select({ id: shifts.id }).from(shifts).where(eq(shifts.reportId, report.id))) await scanZGaps(tx, ctx, s.id);
    return ok({ status: 'checked' as const });
  }));
}

const fixSchema = z.object({ reportId: uuid, comment: reasonSchema });

/** «Попросить правку»: гл. бухгалтер возвращает отчёт управляющему — «Проверен» снимается, у управляющего задача, пока нет новой ревизии. */
export async function requestReportFix(ctx: Ctx, input: z.input<typeof fixSchema>): Promise<Result<{ status: 'submitted' }>> {
  const parsed = fixSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'cash.report.check')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const report = await lockReport(tx, parsed.data.reportId);
    if (!report) return err('NOT_FOUND');
    if (report.status === 'closed') return err('CONFLICT', 'cashctl.err.closedUseRequest');
    if (report.status === 'draft') return err('CONFLICT', 'cashctl.err.notSubmitted');
    await tx.update(dailyReports).set({ status: 'submitted', checkedAt: null, checkedBy: null }).where(eq(dailyReports.id, report.id));
    await tx.insert(dailyReportEvents).values({ reportId: report.id, kind: 'fix_requested', reason: parsed.data.comment, actorUserId: ctx.actor.userId, at: ctx.now });
    return ok({ status: 'submitted' as const });
  }));
}

const editSchema = z.object({ idempotencyKey: uuid, reportId: uuid, reason: reasonSchema });

/**
 * Закрытый отчёт правят только по разрешению учредителя: управляющий своей точки и гл. бухгалтер просят, учредитель решает
 * (`decideClosedEdit`). Идентификатор разрешения потом передаётся в `reviseReport` как `closedEditId`.
 */
export async function requestReportEdit(ctx: Ctx, input: z.input<typeof editSchema>): Promise<Result<{ requestId: Id }>> {
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const found = await withTx(async (tx) => (await tx.select().from(dailyReports).where(eq(dailyReports.id, parsed.data.reportId)))[0] ?? null);
  if (!found) return err('NOT_FOUND');
  if (found.status !== 'closed') return err('CONFLICT', 'cashctl.err.notClosed');
  const asked = await requestClosedEdit(ctx, { idempotencyKey: parsed.data.idempotencyKey, kind: 'day', scopeKey: found.locationId, periodKey: found.businessDate, reason: parsed.data.reason });
  return asked.ok ? ok({ requestId: asked.data.requestId }) : asked;
}
