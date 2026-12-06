import { getLocale } from 'next-intl/server';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Locale } from '@/domain/platform/types';
import { saleInvoiceXlsx } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** GET /doc/[id]/xlsx → накладная отгрузки покупателю файлом (решение 20 части A2B); цена и сумма — только при `seesMoney`. Отказ — Result с кодом HTTP. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const { id } = await params;
  const result = await saleInvoiceXlsx(ctx, { documentId: id, locale: (await getLocale()) as Locale });
  if (!result.ok) return Response.json(result, { status: HTTP_STATUS_BY_CODE[result.error.code] });
  return new Response(Buffer.from(result.data.bytes), { headers: {
    'Content-Type': result.data.mime, 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="${result.data.filename}"`,
  } });
}
