// Чистые константы и типы files: их берёт и браузер (слот фото смены), и сервер.

/** Предел одного файла — фото или PDF (§14, R48). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** Назначения, где вместо фото можно приложить PDF (R48): Z-отчёт смены и чек расхода. Закупка и приёмка — только фото. */
export const PDF_PHOTO_PURPOSES = ['z_report', 'receipt'] as const;
export type PdfPhotoPurpose = (typeof PDF_PHOTO_PURPOSES)[number];
/** Вид файла для показа по `files.mime`: картинка или PDF. */
export type FileKind = 'image' | 'pdf';
