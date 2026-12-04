import { getTranslations } from 'next-intl/server';
import { productImportTemplate } from '@/domain/catalog';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** GET → шаблон импорта товаров (8 колонок §6) на языке админа; не админ — FORBIDDEN. */
export async function GET(): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  if (ctx.actor.role !== 'admin') return Response.json(err('FORBIDDEN'), { status: HTTP_STATUS_BY_CODE.FORBIDDEN });
  const [bytes, t] = await Promise.all([productImportTemplate(ctx.actor.locale), getTranslations({ locale: ctx.actor.locale })]);
  const fileName = `${t('import.page.templateFile')}.xlsx`;
  return new Response(new Blob([bytes as BlobPart], { type: XLSX_MIME }), { headers: {
    'Content-Type': XLSX_MIME, 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="products_template.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  } });
}
