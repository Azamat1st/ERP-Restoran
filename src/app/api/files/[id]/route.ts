import { readPhoto } from '@/domain/files';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { fileHeaders } from './headers';

export const dynamic = 'force-dynamic';

/** GET /api/files/:id → файл; права — files.readPhoto (админ, загрузивший, люди точек документа, автор предложения, отчёт дня — для Z и чека). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const fileId = (await params).id;
  const result = await readPhoto(ctx, { fileId });
  if (!result.ok) return Response.json(result, { status: HTTP_STATUS_BY_CODE[result.error.code] });
  const { stream, mimeType, size, isSensitive } = result.data;
  return new Response(stream, { headers: fileHeaders({ fileId, mimeType, size, isSensitive }) });
}
