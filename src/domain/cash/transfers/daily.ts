// Отчёты дня обслуживаемых точек для менеджера кассы: что сдано, что ещё нет (экран `/cash/daily`).
import { and, desc, eq, inArray } from 'drizzle-orm';
import { dailyReports, locations } from '@/db/schema';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';

export type ServedDailyRow = { id: Id; locationId: Id; locationName: string; businessDate: string; status: 'draft' | 'submitted' | 'checked' | 'closed' };

/** Последние отчёты дня точек менеджера кассы (по умолчанию 30). */
export async function listServedDailyReports(ctx: Ctx, input: { limit?: number } = {}): Promise<Result<ServedDailyRow[]>> {
  if (ctx.actor.role !== 'cash_manager') return err('FORBIDDEN');
  const served = ctx.actor.servedLocationIds ?? [];
  if (served.length === 0) return ok([]);
  return withTx(async (tx) => {
    const rows = await tx.select({ id: dailyReports.id, locationId: dailyReports.locationId, locationName: locations.name, businessDate: dailyReports.businessDate, status: dailyReports.status })
      .from(dailyReports).innerJoin(locations, and(eq(locations.id, dailyReports.locationId))).where(inArray(dailyReports.locationId, served as Id[]))
      .orderBy(desc(dailyReports.businessDate), locations.name).limit(input.limit ?? 30);
    return ok(rows);
  });
}
