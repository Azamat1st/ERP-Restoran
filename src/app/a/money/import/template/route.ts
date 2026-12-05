import { can } from '@/domain/identity/permissions';
import { MONEY_IMPORT_KINDS, MONEY_IMPORT_PERMISSION, moneyImportTemplate, type MoneyImportKind } from '@/domain/money';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** GET ?kind=… → шаблон xlsx на языке пользователя; без права на справочник — FORBIDDEN. */
export async function GET(request: Request): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const kind = new URL(request.url).searchParams.get('kind') ?? '';
  if (!(MONEY_IMPORT_KINDS as readonly string[]).includes(kind)) return Response.json(err('VALIDATION'), { status: HTTP_STATUS_BY_CODE.VALIDATION });
  if (!can(ctx.actor, MONEY_IMPORT_PERMISSION[kind as MoneyImportKind])) return Response.json(err('FORBIDDEN'), { status: HTTP_STATUS_BY_CODE.FORBIDDEN });
  const bytes = await moneyImportTemplate(kind as MoneyImportKind, ctx.actor.locale);
  return new Response(new Blob([bytes as BlobPart], { type: XLSX_MIME }), { headers: {
    'Content-Type': XLSX_MIME, 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="${kind}_template.xlsx"`,
  } });
}
