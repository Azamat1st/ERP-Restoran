import { exportReport, type ReportId } from '@/domain/reports';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { queryToFilters } from '@/ui/table/query';

export const dynamic = 'force-dynamic';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** GET /api/reports/:reportId/export?<фильтры> → .xlsx потоком; ошибка — Result с кодом HTTP по «Границам». */
export async function GET(request: Request, { params }: { params: Promise<{ reportId: string }> }): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const { reportId } = await params;
  const result = await exportReport(ctx, { reportId: reportId as ReportId, filters: queryToFilters(new URL(request.url).searchParams) });
  if (!result.ok) return Response.json(result, { status: HTTP_STATUS_BY_CODE[result.error.code] });
  const fallback = `${reportId}.xlsx`.replace(/[^\w.-]/g, '_');
  return new Response(result.data.stream, { headers: {
    'Content-Type': XLSX_MIME, 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(result.data.fileName)}`,
  } });
}
