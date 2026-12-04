import { IMPORT_MAX_BYTES } from '@/domain/catalog';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Role } from '@/domain/platform/types';

/** Запас на обёртку multipart поверх файла; точный размер файла (5 МБ) проверяет домен. */
const MULTIPART_SLACK_BYTES = 64 * 1024;
const BODY_MAX_BYTES = IMPORT_MAX_BYTES + MULTIPART_SLACK_BYTES;
const PAYLOAD_TOO_LARGE = 413;
const LENGTH_REQUIRED = 411;

const fileError = (status: number, messageKey: string) =>
  Response.json(err('VALIDATION', 'errors.validation', { fields: { file: messageKey } }), { status });

/**
 * Проверки предпросмотра импорта до чтения тела, по порядку: Origin (proxy проверяет его только у /api/) → сессия и роль
 * админа → Content-Length. null — можно читать тело.
 */
export async function previewGate(req: { origin: string | null; contentLength: string | null }, appOrigin: string,
  getRole: () => Promise<Role | null>): Promise<Response | null> {
  if (req.origin !== appOrigin) {
    return Response.json(err('FORBIDDEN', 'errors.forbidden', { meta: { reason: 'origin' } }), { status: HTTP_STATUS_BY_CODE.FORBIDDEN });
  }
  const role = await getRole();
  if (!role) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  if (role !== 'admin') return Response.json(err('FORBIDDEN'), { status: HTTP_STATUS_BY_CODE.FORBIDDEN });
  const length = req.contentLength === null ? Number.NaN : Number(req.contentLength);
  if (!Number.isFinite(length)) return fileError(LENGTH_REQUIRED, 'import.error.badFile');
  return length > BODY_MAX_BYTES ? fileError(PAYLOAD_TOO_LARGE, 'import.error.tooLarge') : null;
}
