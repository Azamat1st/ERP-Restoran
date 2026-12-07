// Шифр кадровых файлов на диске (R53, решение 9.2): AES-256-GCM, случайный IV 12 байт на файл, тег 16 байт, AAD — путь файла
// (содержимое привязано к месту). Раскладка: «ERPHR» (5 байт) · версия 0x01 · IV · тег · шифротекст. Файл ≤ 10 МБ — целиком в памяти:
// подменённый файл не уйдёт частично. Модуль внутренний: наружу из files не выставляется.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { config } from '@/domain/platform';

const MAGIC = Buffer.from('ERPHR', 'latin1');
const VERSION = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const IV_START = MAGIC.length + 1;
const HEADER_BYTES = IV_START + IV_BYTES + TAG_BYTES;
const ALGORITHM = 'aes-256-gcm';

/** Зашифровать содержимое для записи на диск по пути `aad`. */
export function encryptFile(plain: Uint8Array, aad: string, key: Buffer = config.hrFilesKey): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
}

/** Расшифровать файл с диска; бросает на чужой метке, версии, пути или теге (чужой ключ, подмена). */
export function decryptFile(blob: Uint8Array, aad: string, key: Buffer = config.hrFilesKey): Buffer {
  const data = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  if (data.length < HEADER_BYTES || !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('files.crypto.badMagic');
  if (data[MAGIC.length] !== VERSION) throw new Error('files.crypto.badVersion');
  const decipher = createDecipheriv(ALGORITHM, key, data.subarray(IV_START, IV_START + IV_BYTES), { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(data.subarray(IV_START + IV_BYTES, HEADER_BYTES));
  return Buffer.concat([decipher.update(data.subarray(HEADER_BYTES)), decipher.final()]);
}

/**
 * `files.sha256` зашифрованного файла: HMAC-SHA256 открытого содержимого с ключом, а не открытый sha256 — по нему владелец копии документа
 * не подтвердит, что тот лежит в базе. Колонка нигде не служит поиском.
 */
export function sealedDigest(plain: Uint8Array, key: Buffer = config.hrFilesKey): string {
  return createHmac('sha256', key).update(plain).digest('hex');
}
