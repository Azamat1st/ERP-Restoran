import { type PhotoPurpose, storePhoto } from '@/domain/files';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { readPhotoUpload } from './body';

export const dynamic = 'force-dynamic';

const reply = (result: Result<unknown>) => Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code] });

/**
 * POST /api/photos — multipart: file, meta = {idempotencyKey, purpose, exifTakenAt, fileModifiedAt} → Result<{ fileId, takenAt, takenAtSource }>.
 * Сессия — до чтения тела; тело читается потоком с пределом (`readPhotoUpload`). Origin сверяет src/proxy.ts;
 * тип по первым байтам, размер, права на назначение и идемпотентность — files.storePhoto.
 */
export async function POST(request: Request): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return reply(err('UNAUTHENTICATED'));
  const upload = await readPhotoUpload(request);
  if (!upload.ok) return reply(upload);
  const { bytes, mimeType, meta } = upload.data;
  return reply(await storePhoto(ctx, {
    idempotencyKey: meta.idempotencyKey,
    purpose: meta.purpose as PhotoPurpose, // значение проверяет zod команды
    exifTakenAt: meta.exifTakenAt,
    fileModifiedAt: meta.fileModifiedAt,
    bytes,
    mimeType,
  }));
}
