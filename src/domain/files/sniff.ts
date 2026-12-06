// Тип изображения по первым байтам (§14): JPEG, PNG, WebP, HEIC. Заявленному типу клиента не верим.
export type ImageType = { mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf'; ext: 'jpg' | 'png' | 'webp' | 'heic' | 'pdf' };

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
const startsWith = (bytes: Uint8Array, sig: number[]) => sig.every((b, i) => bytes[i] === b);

export function sniffImage(bytes: Uint8Array): ImageType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: 'jpg' };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', ext: 'png' };
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(bytes, 8, 12))) return { mime: 'image/heic', ext: 'heic' };
  return null;
}

/** Кадровые документы (договор) допускают ещё и PDF: сигнатура `%PDF-` в начале файла. */
export function sniffPdf(bytes: Uint8Array): ImageType | null {
  return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) ? { mime: 'application/pdf', ext: 'pdf' } : null;
}
