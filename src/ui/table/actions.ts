'use server';

import { err } from '@/domain/platform/result';
import { type ReportId, type ReportPage, runReport } from '@/domain/reports';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import type { ActionResponse } from '@/ui/kit/submit';

/**
 * Страница отчёта для DataTable: новые фильтры (cursor = null) или следующая страница по курсору. Проверки — в runReport.
 * Только чтение: currentCtx, а не actionCtx — продление cookie в действии заставило бы Next перерисовать страницу
 * и сбросить таблицу к фильтрам из адреса.
 */
export async function loadReportPageAction(reportId: ReportId, filters: Record<string, unknown>, cursor: string | null):
  Promise<ActionResponse<ReportPage>> {
  return guardAction('reports.page', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    return runReport(ctx, { reportId, filters, page: { cursor } });
  });
}
