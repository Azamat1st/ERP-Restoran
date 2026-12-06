import { readPhoto } from '@/domain/files';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** Кэшировать можно только в браузере этого человека: права проверяются на каждый запрос (§14). */
const PHOTO_CACHE_CONTROL = 'private, max-age=86400';
/** Кадровые документы (паспорт, патент) браузер не запоминает: каждое открытие идёт на сервер и в журнал просмотров. */
const HR_CACHE_CONTROL = 'private, no-store';
const isImage = (mimeType: string) => mimeType.startsWith('image/');

/** GET /api/files/:id → изображение; права — files.readPhoto (админ, загрузивший, люди точек документа, автор предложения). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const result = await readPhoto(ctx, { fileId: (await params).id });
  if (!result.ok) return Response.json(result, { status: HTTP_STATUS_BY_CODE[result.error.code] });
  return new Response(result.data.stream, {
    headers: {
      'Content-Type': result.data.mimeType,
      'Content-Length': String(result.data.size),
      'Cache-Control': result.data.isSensitive ? HR_CACHE_CONTROL : PHOTO_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
      // Кадровый PDF скачивается, а не открывается во вкладке; изображения остаются inline.
      ...(result.data.isSensitive && !isImage(result.data.mimeType) ? { 'Content-Disposition': 'attachment' } : {}),
    },
  });
}
