import { z } from 'zod';
import { MAX_PHOTO_BYTES } from '@/domain/files/types';
import { err, ok } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import { readBodyUpTo } from '@/app/api/read-body';

/** Файл до 10 МБ плюс поля формы и границы multipart: больше этого тело не читаем вовсе. */
export const MAX_PHOTO_BODY_BYTES = MAX_PHOTO_BYTES + 256 * 1024;

/** Прокси Next отдаёт маршруту не больше ~10 МБ (на деле чуть меньше): тело такого размера уже оборвано (как в /api/hr/documents). */
const PROXY_CUTOFF_BYTES = MAX_PHOTO_BYTES - 64 * 1024;

const metaSchema = z.object({
  idempotencyKey: z.string(),
  purpose: z.string(),
  exifTakenAt: z.string().nullish(),
  fileModifiedAt: z.string().nullish(),
});

export type PhotoUpload = {
  bytes: Uint8Array;
  mimeType: string;
  meta: { idempotencyKey: string; purpose: string; exifTakenAt: string | null; fileModifiedAt: string | null };
};

/** Как в files.storePhoto: общий текст и ключ поля file. */
const invalid = (fileKey = 'errors.field.invalid'): Result<never> => err('VALIDATION', 'errors.validation', { fields: { file: fileKey } });

function parseMeta(raw: string): PhotoUpload['meta'] | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const meta = metaSchema.safeParse(json);
  if (!meta.success) return null;
  return { ...meta.data, exifTakenAt: meta.data.exifTakenAt ?? null, fileModifiedAt: meta.data.fileModifiedAt ?? null };
}

/**
 * Тело POST /api/photos — multipart: file, meta = {idempotencyKey, purpose, exifTakenAt, fileModifiedAt}.
 * Читается потоком с пределом `MAX_PHOTO_BODY_BYTES` (formData() прочёл бы всё тело в память); зовётся после проверки сессии.
 */
export async function readPhotoUpload(request: Request): Promise<Result<PhotoUpload>> {
  const body = await readBodyUpTo(request, MAX_PHOTO_BODY_BYTES);
  if (body.isTooLarge || body.bytes.length >= PROXY_CUTOFF_BYTES) return invalid('files.tooLarge');
  const form = await new Response(body.bytes, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null);
  const file = form?.get('file');
  const metaRaw = form?.get('meta');
  if (!(file instanceof Blob) || typeof metaRaw !== 'string') return invalid();
  if (file.size === 0) return invalid('files.empty');
  if (file.size > MAX_PHOTO_BYTES) return invalid('files.tooLarge');
  const meta = parseMeta(metaRaw);
  if (!meta) return invalid();
  return ok({ bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, meta });
}
