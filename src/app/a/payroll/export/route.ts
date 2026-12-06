import { getLocale } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { translator } from '@/domain/catalog/translate';
import { exportPayrollSheet, SHEET_FILTERS, type SheetFilter } from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Locale } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** GET /a/payroll/export?month=YYYY-MM&place=&format=csv|xlsx → ведомость файлом; колонки — те же, что на экране роли. Ошибка — Result с кодом HTTP. */
export async function GET(request: Request): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const sp = new URL(request.url).searchParams;
  const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  const locale = (await getLocale()) as Locale;
  const [t, locs] = await Promise.all([translator(locale), listLocations(ctx, {})]);
  const result = await exportPayrollSheet(ctx, {
    month: sp.get('month') ?? '', place: sp.get('place') || undefined, format, t,
    filter: (SHEET_FILTERS as readonly string[]).includes(sp.get('filter') ?? '') ? (sp.get('filter') as SheetFilter) : undefined,
    search: sp.get('q') || undefined, ip: sp.get('ip') || undefined,
    employment: sp.get('employment') === 'official' || sp.get('employment') === 'unofficial' ? (sp.get('employment') as 'official' | 'unofficial') : undefined,
    locationNames: new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name])),
  });
  if (!result.ok) return Response.json(result, { status: HTTP_STATUS_BY_CODE[result.error.code] });
  return new Response(Buffer.from(result.data.bytes), { headers: {
    'Content-Type': result.data.mime, 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="${result.data.filename}"`,
  } });
}
