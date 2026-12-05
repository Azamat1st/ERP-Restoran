import { config as appConfig } from '@/domain/platform/config';
import { can } from '@/domain/identity/permissions';
import { importMoneyRefs, MONEY_IMPORT_KINDS, MONEY_IMPORT_PERMISSION, type MoneyImportKind } from '@/domain/money';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { IMPORT_MAX_BYTES } from '@/domain/catalog';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** Запас на обёртку multipart поверх файла; точный размер файла проверяет домен. */
const MULTIPART_SLACK_BYTES = 64 * 1024;
const PAYLOAD_TOO_LARGE = 413;
const fileError = (messageKey: string, status: number) =>
  Response.json(err('VALIDATION', 'errors.validation', { fields: { file: messageKey } }), { status });

/**
 * POST ?kind=… multipart (`file`, `commit` = 1) → Result предпросмотра или записи. Маршрут, а не server action: файл до 5 МБ
 * больше лимита действия. Права проверяет команда домена (у каждого вида свои).
 */
export async function POST(request: Request): Promise<Response> {
  if (request.headers.get('origin') !== new URL(appConfig.appUrl).origin) {
    return Response.json(err('FORBIDDEN', 'errors.forbidden', { meta: { reason: 'origin' } }), { status: HTTP_STATUS_BY_CODE.FORBIDDEN });
  }
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  // Право на вид — до чтения тела: вид приходит в адресе, без права файл не читаем.
  const kind = new URL(request.url).searchParams.get('kind') ?? '';
  if (!(MONEY_IMPORT_KINDS as readonly string[]).includes(kind)) return Response.json(err('VALIDATION'), { status: HTTP_STATUS_BY_CODE.VALIDATION });
  if (!can(ctx.actor, MONEY_IMPORT_PERMISSION[kind as MoneyImportKind])) return Response.json(err('FORBIDDEN'), { status: HTTP_STATUS_BY_CODE.FORBIDDEN });
  const length = Number(request.headers.get('content-length'));
  if (!Number.isFinite(length) || request.headers.get('content-length') === null) return fileError('import.error.badFile', 411);
  if (length > IMPORT_MAX_BYTES + MULTIPART_SLACK_BYTES) return fileError('import.error.tooLarge', PAYLOAD_TOO_LARGE);
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return fileError('import.error.badFile', HTTP_STATUS_BY_CODE.VALIDATION);
  const result = await importMoneyRefs(ctx, {
    kind: kind as MoneyImportKind, fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), dryRun: form?.get('commit') !== '1',
  });
  return Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code], headers: { 'Cache-Control': 'private, no-store' } });
}
