// Заголовки ответа GET /api/files/:id: кэш и как браузер показывает файл (§14, R48).

/** Кэшировать можно только в браузере этого человека: права проверяются на каждый запрос (§14). */
const PHOTO_CACHE_CONTROL = 'private, max-age=86400';
/** Кадровые документы (паспорт, патент) браузер не запоминает: каждое открытие идёт на сервер и в журнал просмотров. */
const HR_CACHE_CONTROL = 'private, no-store';
const isImage = (mimeType: string) => mimeType.startsWith('image/');
const EXT_BY_MIME: Record<string, string> = { 'application/pdf': 'pdf' };

export type ServedFile = { fileId: string; mimeType: string; size: number; isSensitive: boolean };

/** Картинка открывается во вкладке; любой другой файл (PDF Z, чека, кадровый) — только скачивание: просмотрщик не исполняет JS из PDF на домене приложения. */
export function fileHeaders(f: ServedFile): Record<string, string> {
  const ext = EXT_BY_MIME[f.mimeType];
  return {
    'Content-Type': f.mimeType,
    'Content-Length': String(f.size),
    'Cache-Control': f.isSensitive ? HR_CACHE_CONTROL : PHOTO_CACHE_CONTROL,
    'X-Content-Type-Options': 'nosniff',
    ...(isImage(f.mimeType) ? {} : { 'Content-Disposition': ext ? `attachment; filename="${f.fileId}.${ext}"` : 'attachment' }),
  };
}
