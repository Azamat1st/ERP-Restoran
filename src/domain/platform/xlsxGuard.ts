// Страж xlsx перед разбором — один на все места, где файл читает ExcelJS (выписка банка, файл зарплаты 1С, импорт товаров, справочников
// денег и сотрудников). ExcelJS распаковывает весь архив в память раньше, чем можно проверить число строк, поэтому распакованный размер
// считается здесь, до него: настоящими байтами, потоком и с обрывом на пределе. Размеру из оглавления zip верить нельзя — файл пишет его сам.
import { constants, createInflateRaw } from 'node:zlib';

/** Предел распакованного размера xlsx. */
export const MAX_XLSX_UNPACKED_BYTES = 64 * 1024 * 1024;

export type XlsxGuardVerdict = 'ok' | 'notZip' | 'tooLarge';

const END_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_BYTES = 22;
const CENTRAL_BYTES = 46;
const LOCAL_BYTES = 30;
const MAX_COMMENT_BYTES = 0xffff;
const UINT16_MAX = 0xffff;
const UINT32_MAX = 0xffffffff;
const STORED = 0;
const DEFLATED = 8;

type ZipEntry = { method: number; start: number; end: number };

/**
 * Записи архива — так же, как их найдёт JSZip внутри ExcelJS: последний конец оглавления, записи оглавления подряд, сжатые данные по
 * смещению локального заголовка и сжатому размеру из оглавления. Всё, что JSZip прочёл бы иначе, чем страж (zip64, данные перед архивом,
 * записи сверх объявленного числа, оглавление не вплотную к своему концу), — не xlsx: `null`.
 */
function zipEntries(bytes: Uint8Array): ZipEntry[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.byteLength - 4; i >= Math.max(0, bytes.byteLength - END_BYTES - MAX_COMMENT_BYTES); i -= 1) if (view.getUint32(i, true) === END_SIGNATURE) { end = i; break; }
  if (end < 0 || end + END_BYTES > bytes.byteLength) return null;
  const count = view.getUint16(end + 10, true);
  const directoryBytes = view.getUint32(end + 12, true);
  const directoryStart = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0 || view.getUint16(end + 8, true) !== count) return null;
  if (count === UINT16_MAX || directoryBytes === UINT32_MAX || directoryStart === UINT32_MAX || directoryStart + directoryBytes !== end) return null;
  const entries: ZipEntry[] = [];
  let at = directoryStart;
  while (at + CENTRAL_BYTES <= end && view.getUint32(at, true) === CENTRAL_SIGNATURE) {
    const packedBytes = view.getUint32(at + 20, true);
    const local = view.getUint32(at + 42, true);
    if (packedBytes === UINT32_MAX || view.getUint32(at + 24, true) === UINT32_MAX || local === UINT32_MAX) return null;
    if (local + LOCAL_BYTES > directoryStart || view.getUint32(local, true) !== LOCAL_SIGNATURE) return null;
    const start = local + LOCAL_BYTES + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + packedBytes > directoryStart) return null;
    entries.push({ method: view.getUint16(at + 10, true), start, end: start + packedBytes });
    at += CENTRAL_BYTES + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return at === end && entries.length === count ? entries : null;
}

/**
 * Настоящий распакованный размер сжатой записи; распаковка обрывается, как только он больше `limit` (ответ — `limit + 1`). Битый поток — `null`;
 * оборванный считается до обрыва (`Z_SYNC_FLUSH`): JSZip такой поток тоже дочитывает, сколько есть.
 */
function inflatedBytes(packed: Uint8Array, limit: number): Promise<number | null> {
  return new Promise((resolve) => {
    const inflate = createInflateRaw({ finishFlush: constants.Z_SYNC_FLUSH });
    let total = 0;
    inflate.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total <= limit) return;
      inflate.destroy();
      resolve(limit + 1);
    });
    inflate.on('end', () => resolve(total));
    inflate.on('error', () => resolve(null));
    inflate.end(packed);
  });
}

/**
 * Можно ли отдавать файл ExcelJS: `notZip` — не архив xlsx (или архив, который страж и JSZip прочли бы по-разному), `tooLarge` — в распакованном
 * виде больше `limit`. Память при проверке не растёт с размером бомбы: распакованное считается и сразу отпускается.
 */
export async function xlsxUnpackGuard(bytes: Uint8Array, limit: number = MAX_XLSX_UNPACKED_BYTES): Promise<XlsxGuardVerdict> {
  const entries = zipEntries(bytes);
  if (!entries) return 'notZip';
  let left = limit;
  for (const entry of entries) {
    const packed = bytes.subarray(entry.start, entry.end);
    const size = entry.method === STORED || packed.byteLength === 0 ? packed.byteLength : entry.method === DEFLATED ? await inflatedBytes(packed, left) : null;
    if (size === null) return 'notZip';
    if (size > left) return 'tooLarge';
    left -= size;
  }
  return 'ok';
}
