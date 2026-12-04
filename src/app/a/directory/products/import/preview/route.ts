import { importProductsPreview } from '@/domain/catalog';
import { config as appConfig } from '@/domain/platform/config';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { previewGate } from './gate';

export const dynamic = 'force-dynamic';

/** POST multipart file → Result предпросмотра. Маршрут, а не server action: файл до 5 МБ больше лимита действия (1 МБ). */
export async function POST(request: Request): Promise<Response> {
  const headers = { origin: request.headers.get('origin'), contentLength: request.headers.get('content-length') };
  const rejected = await previewGate(headers, new URL(appConfig.appUrl).origin, async () => (await currentCtx())?.actor.role ?? null);
  if (rejected) return rejected;
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return Response.json(err('VALIDATION', 'errors.validation', { fields: { file: 'import.error.badFile' } }), { status: HTTP_STATUS_BY_CODE.VALIDATION });
  }
  const result = await importProductsPreview(ctx, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  return Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code], headers: { 'Cache-Control': 'private, no-store' } });
}
