import { z } from 'zod';
import { MAX_PHOTO_BYTES, type PhotoPurpose, storePhoto } from '@/domain/files';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

const metaSchema = z.object({
  idempotencyKey: z.string(),
  purpose: z.string(),
  exifTakenAt: z.string().nullish(),
  fileModifiedAt: z.string().nullish(),
});

const reply = (result: Result<unknown>) => Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code] });
/** Как в files.storePhoto: общий текст и ключ поля file. */
const invalid = (fileKey = 'errors.field.invalid') => reply(err('VALIDATION', 'errors.validation', { fields: { file: fileKey } }));

/**
 * POST /api/photos — multipart: file, meta = {idempotencyKey, purpose, exifTakenAt, fileModifiedAt} → Result<{ fileId, takenAt, takenAtSource }>.
 * Origin сверяет src/proxy.ts; тип по первым байтам, размер, права и идемпотентность — files.storePhoto.
 */
export async function POST(request: Request): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return reply(err('UNAUTHENTICATED'));
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const metaRaw = form?.get('meta');
  if (!(file instanceof Blob) || typeof metaRaw !== 'string') return invalid();
  if (file.size === 0) return invalid('files.empty');
  if (file.size > MAX_PHOTO_BYTES) return invalid('files.tooLarge');
  let metaJson: unknown;
  try {
    metaJson = JSON.parse(metaRaw);
  } catch {
    return invalid();
  }
  const meta = metaSchema.safeParse(metaJson);
  if (!meta.success) return invalid();
  const result = await storePhoto(ctx, {
    idempotencyKey: meta.data.idempotencyKey,
    purpose: meta.data.purpose as PhotoPurpose, // значение проверяет zod команды
    exifTakenAt: meta.data.exifTakenAt ?? null,
    fileModifiedAt: meta.data.fileModifiedAt ?? null,
    bytes: new Uint8Array(await file.arrayBuffer()),
    mimeType: file.type,
  });
  return reply(result);
}
