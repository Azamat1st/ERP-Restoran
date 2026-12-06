import { MAX_PHOTO_BYTES } from '@/domain/files';
import { getHrAccess, HR_DOC_KINDS, uploadHrDocument, type HrDocKind } from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** Файл до 10 МБ плюс поля формы и границы multipart: больше этого тело не читаем вовсе. */
const MAX_BODY_BYTES = MAX_PHOTO_BYTES + 256 * 1024;

/** Читает тело потоком и бросает чтение, как только оно больше предела: Content-Length не заменяет счёт реальных байтов. */
async function readBodyUpTo(request: Request, limit: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; isTooLarge: boolean }> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      return { bytes: new Uint8Array(0), isTooLarge: true };
    }
    chunks.push(value);
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks)), isTooLarge: false };
}

/** Прокси Next отдаёт маршруту не больше ~10 МБ (на деле чуть меньше): тело такого размера уже оборвано. */
const PROXY_CUTOFF_BYTES = MAX_PHOTO_BYTES - 64 * 1024;

const reply = (result: Result<unknown>) => Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code] });
const invalid = (field: string, key = 'errors.field.invalid') => reply(err('VALIDATION', 'errors.validation', { fields: { [field]: key } }));

/**
 * POST /api/hr/documents?employeeId=… — multipart: idempotencyKey, kind, consent, file → Result<{ hrDocumentId }>.
 * Сессия и право на сотрудника проверяются до чтения тела; размер — по счёту байтов тела и по самому файлу; тип по первым байтам и права — uploadHrDocument.
 * Origin сверяет src/proxy.ts. Лимит server actions не трогаем: файл идёт сюда.
 */
export async function POST(request: Request): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return reply(err('UNAUTHENTICATED'));
  const employeeId = new URL(request.url).searchParams.get('employeeId') ?? '';
  const access = await getHrAccess(ctx, { employeeId });
  if (!access.ok) return reply(access);
  if (!access.data.canUpload) return reply(err('FORBIDDEN'));
  const body = await readBodyUpTo(request, MAX_BODY_BYTES);
  // Прокси Next обрезает тело на 10 МБ (оборванный multipart разбирается без файла): тело, дошедшее почти до этого предела, — файл слишком большой (ниже — обычная проверка размера файла).
  if (body.isTooLarge || body.bytes.length >= PROXY_CUTOFF_BYTES) return invalid('file', 'files.tooLarge');
  const form = await new Response(body.bytes, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null);
  const file = form?.get('file');
  const kind = String(form?.get('kind') ?? '');
  if (!(file instanceof Blob)) return invalid('file');
  if (file.size === 0) return invalid('file', 'files.empty');
  if (file.size > MAX_PHOTO_BYTES) return invalid('file', 'files.tooLarge');
  if (!HR_DOC_KINDS.includes(kind as HrDocKind)) return invalid('kind');
  return reply(await uploadHrDocument(ctx, {
    idempotencyKey: String(form?.get('idempotencyKey') ?? ''), employeeId, kind: kind as HrDocKind,
    bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, consentGiven: (form?.get('consent') === 'true') as true,
  }));
}
