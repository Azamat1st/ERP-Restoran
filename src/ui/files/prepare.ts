// Подготовка снимка на телефоне (§14): время снимка до сжатия, затем сжатие canvas. Только браузер.

/** Длинная сторона после сжатия и качество JPEG (§14: «обычно 200–400 КБ»). */
export const MAX_SIDE_PX = 1600;
export const JPEG_QUALITY = 0.8;

export type CapturedPhoto = { blob: Blob; exifTakenAt: string | null; fileModifiedAt: string | null };

/** Вписывает размер в квадрат maxSide, не увеличивая. */
export function fitWithin(width: number, height: number, maxSide = MAX_SIDE_PX): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** EXIF DateTimeOriginal или null: нет EXIF (скриншот, картинка из мессенджера) — обычный случай, время возьмут из файла. */
export async function readExifTakenAt(file: Blob): Promise<string | null> {
  try {
    const { default: exifr } = await import('exifr');
    const tags: { DateTimeOriginal?: unknown } | undefined = await exifr.parse(file, { pick: ['DateTimeOriginal'] });
    const at = tags?.DateTimeOriginal;
    return at instanceof Date && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
  } catch {
    // Формат без EXIF или нечитаемый — по §14 время берётся из файла (fileModifiedAt), источник станет 'file'.
    return null;
  }
}

/** JPEG ≈ 0,8 с длинной стороной до 1600 px; null — браузер не декодирует (HEIC), уйдёт оригинал. */
async function compress(file: Blob): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  const size = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return null;
  }
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', JPEG_QUALITY));
}

/** Время снимка читается ДО сжатия: canvas стирает EXIF. */
export async function preparePhoto(file: File): Promise<CapturedPhoto> {
  const exifTakenAt = await readExifTakenAt(file);
  const fileModifiedAt = file.lastModified ? new Date(file.lastModified).toISOString() : null;
  const blob = (await compress(file)) ?? file;
  return { blob, exifTakenAt, fileModifiedAt };
}
