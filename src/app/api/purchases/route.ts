import { z } from 'zod';
import { MAX_PHOTO_BYTES } from '@/domain/files';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Result } from '@/domain/platform/types';
import { submitPurchaseWithPhotos, type PurchaseInput, type PurchasePhotoUpload } from '@/domain/purchasing';
import { readBodyUpTo } from '@/app/api/read-body';
import { purchaserAccess } from '@/app/p/access';
import { OWNER_HEADER } from '@/offline/post';

export const dynamic = 'force-dynamic';

const MAX_PHOTOS = 10;
/** Тело больше этого не читаем вовсе: прокси Next всё равно режет его на ~10 МБ, а закупка (до 10 фото после сжатия до 1600 px, JPEG 0,8) — единицы мегабайт. */
const MAX_BODY_BYTES = MAX_PHOTO_BYTES + 256 * 1024;
/** Прокси обрезает тело на 10 МБ (оборванный multipart не разбирается): тело, дошедшее почти до предела, — слишком большое. */
const PROXY_CUTOFF_BYTES = MAX_PHOTO_BYTES - 64 * 1024;
const PHOTO_FIELD = /^photo_(\d{1,2})$/;
const metaSchema = z.object({
  role: z.enum(['receipt', 'invoice', 'goods']),
  exifTakenAt: z.string().nullish(),
  fileModifiedAt: z.string().nullish(),
});

const reply = (result: Result<unknown>) => Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code] });
const invalid = (field: string, key = 'errors.field.invalid') => reply(err('VALIDATION', 'errors.validation', { fields: { [field]: key } }));

function parseJson(raw: FormDataEntryValue | null): unknown {
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Файлы photo_<n> и их photo_<n>_meta; null — форма собрана неверно (ответ уже готов). */
async function readPhotos(form: FormData): Promise<PurchasePhotoUpload[] | Response> {
  const photos: PurchasePhotoUpload[] = [];
  for (const [name, value] of form.entries()) {
    const match = PHOTO_FIELD.exec(name);
    if (!match) continue;
    if (!(value instanceof Blob) || value.size === 0) return invalid('photos', 'files.empty');
    if (value.size > MAX_PHOTO_BYTES) return invalid('photos', 'files.tooLarge');
    const meta = metaSchema.safeParse(parseJson(form.get(`${name}_meta`)));
    if (!meta.success) return invalid('photos');
    photos.push({ n: Number(match[1]), bytes: new Uint8Array(await value.arrayBuffer()), mimeType: value.type, role: meta.data.role,
      exifTakenAt: meta.data.exifTakenAt ?? null, fileModifiedAt: meta.data.fileModifiedAt ?? null });
  }
  return photos.length > MAX_PHOTOS ? invalid('photos') : photos;
}

/**
 * POST /api/purchases — multipart: payload = JSON PurchaseInput (photos[].fileId = "local:<n>"), photo_<n>, photo_<n>_meta
 * = {exifTakenAt, fileModifiedAt, role} → Result<{ documentId, number, status, alerts }>. Фото и документ одной транзакцией,
 * идемпотентно по payload.idempotencyKey (фото — по "<key>:<n>"). Origin сверяет src/proxy.ts.
 */
export async function POST(request: Request): Promise<Response> {
  const access = await purchaserAccess();
  if (!access.ok) return reply(access);
  // Закупка из очереди телефона — только под сессией её владельца; чужая сессия — ответ как без входа, элемент ждёт владельца (§15).
  if (request.headers.get(OWNER_HEADER) !== access.data.actor.userId) return reply(err('UNAUTHENTICATED'));
  const body = await readBodyUpTo(request, MAX_BODY_BYTES);
  if (body.isTooLarge || body.bytes.length >= PROXY_CUTOFF_BYTES) return invalid('photos', 'files.tooLarge');
  const form = await new Response(body.bytes, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null);
  if (!form) return invalid('payload');
  const payload = parseJson(form.get('payload'));
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return invalid('payload');
  const photos = await readPhotos(form);
  if (photos instanceof Response) return photos;
  // Форму payload проверяет zod команды (purchasing.preparePurchase).
  return reply(await submitPurchaseWithPhotos(access.data, { payload: payload as PurchaseInput, photos }));
}
