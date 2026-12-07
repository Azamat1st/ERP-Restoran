// Кадровые файлы, загруженные до шифрования (R53.1, решение 9.5): их шифрует скрипт `npm run files:encrypt-hr`.
import { randomUUID } from 'node:crypto';
import { open, readFile, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { files } from '@/db/schema';
import { config, logger } from '@/domain/platform';
import { explicitHrFilesKey } from '@/domain/platform/config';
import { decryptFile, encryptFile, sealedDigest } from './crypto';

/** Журнал «к удалению» в корне UPLOAD_DIR: по строке на путь относительно UPLOAD_DIR; дописывается с fsync до UPDATE. */
const PENDING_FILE = '.encrypt-hr-pending';
/** Один запуск за раз: advisory-lock держит отдельная транзакция на всё время запуска. */
const RUN_LOCK_KEY = 2026120701;

const REFUSALS = {
  missingKey: 'HR_FILES_KEY не задан: кадровые файлы шифруются только явно заданным ключом сервера, встроенный ключ разработки не подходит. Ничего не изменено.',
  wrongKey: 'HR_FILES_KEY не тот: уже зашифрованный кадровый файл этим ключом не открывается. Ничего не изменено.',
  busy: 'Шифрование кадровых файлов уже идёт в другом запуске. Ничего не изменено.',
} as const;

/** Отказ скрипта до любых изменений; текст называет только имя ключа, не его значение. */
export class EncryptHrRefused extends Error {
  constructor(readonly reason: keyof typeof REFUSALS) {
    super(REFUSALS[reason]);
    this.name = 'EncryptHrRefused';
  }
}

/**
 * Для каждой строки `hr_document` без шифра: оба пути (старый открытый и новый) — в журнал «к удалению» → зашифрованный файл по новому
 * пути с fsync → одним UPDATE `path`, `encrypted = true` и `sha256` = HMAC с ключом → удаляется тот путь, на который не ссылается ни одна строка `files`.
 * Запуск начинается с журнала прошлого: сбой после UPDATE оставил открытую копию, до UPDATE — лишний новый файл; повтор убирает оба.
 * Ключ — только явно заданный `HR_FILES_KEY` из `env` (окружение скрипта) при любом `NODE_ENV`, и им должен открываться уже
 * зашифрованный файл; иначе отказ, ничего не тронуто.
 */
export async function encryptPlainHrFiles(env: Record<string, string | undefined>): Promise<{ encrypted: number; missing: number }> {
  const key = explicitHrFilesKey(env);
  if (!key) throw new EncryptHrRefused('missingKey');
  return withRunLock(async () => {
    await assertKeyOpensSealed(key);
    await drainPending();
    const result = await encryptRows(key);
    await drainPending();
    return result;
  });
}

async function encryptRows(key: Buffer): Promise<{ encrypted: number; missing: number }> {
  const rows = await getDb().select({ id: files.id, path: files.path }).from(files)
    .where(and(eq(files.purpose, 'hr_document'), eq(files.encrypted, false)));
  let encrypted = 0;
  let missing = 0;
  for (const row of rows) {
    const oldFull = lexicalInside(row.path);
    const plain = oldFull ? await readFile(oldFull).catch(ifMissing(null)) : null;
    if (!plain) {
      logger.error(oldFull ? 'files.missing_on_disk' : 'files.path_outside_upload_dir', { fileId: row.id });
      missing += 1;
      continue;
    }
    const newPath = path.join(path.dirname(row.path), `${randomUUID()}${path.extname(row.path)}`);
    await rememberPending([row.path, newPath]);
    await writeDurably(path.join(config.uploadDir, newPath), encryptFile(plain, newPath, key));
    const updated = await getDb().update(files).set({ path: newPath, encrypted: true, sha256: sealedDigest(plain, key) })
      .where(and(eq(files.id, row.id), eq(files.path, row.path), eq(files.encrypted, false))).returning({ id: files.id });
    await removeUnreferenced([row.path, newPath]); // обновили — уходит открытая копия; нет (строку изменили) — лишний новый файл
    if (updated.length > 0) encrypted += 1;
  }
  return { encrypted, missing };
}

/**
 * Ключ тот же, что у сервера: первый найденный на диске уже зашифрованный файл расшифровывается им; не открылся — отказ до любых изменений.
 * Зашифрованных файлов на диске нет — сверять не с чем, проход идёт.
 */
async function assertKeyOpensSealed(key: Buffer): Promise<void> {
  const sealed = await getDb().select({ id: files.id, path: files.path }).from(files).where(eq(files.encrypted, true)).orderBy(desc(files.uploadedAt));
  for (const row of sealed) {
    const full = lexicalInside(row.path);
    const blob = full ? await readFile(full).catch(ifMissing(null)) : null;
    if (!blob) continue;
    try {
      decryptFile(blob, row.path, key);
      return;
    } catch {
      throw new EncryptHrRefused('wrongKey');
    }
  }
}

/** Транзакция-держатель только хранит блокировку (падение процесса снимает её с соединением); работа идёт своими запросами, каждый фиксируется сразу. */
async function withRunLock<T>(fn: () => Promise<T>): Promise<T> {
  return getDb().transaction(async (holder) => {
    const { rows } = await holder.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(${RUN_LOCK_KEY}) as locked`);
    if (!rows[0]?.locked) throw new EncryptHrRefused('busy');
    return fn();
  });
}

const pendingFile = () => path.join(config.uploadDir, PENDING_FILE);

/** Дописать пути в журнал и сбросить на диск до UPDATE. */
async function rememberPending(relPaths: readonly string[]): Promise<void> {
  const handle = await open(pendingFile(), 'a');
  try {
    await handle.appendFile(relPaths.map((rel) => `${rel}\n`).join(''));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await syncDir(config.uploadDir);
}

/** Добрать журнал: удалить пути без ссылки из `files`, затем сам журнал. Строка без перевода в конце — недописанная при сбое, пропускается. */
async function drainPending(): Promise<void> {
  const lines = (await readFile(pendingFile(), 'utf8').catch(ifMissing(''))).split('\n');
  lines.pop();
  await removeUnreferenced(lines.filter(Boolean));
  await rm(pendingFile(), { force: true });
}

/** Удалить с диска пути, на которые не ссылается ни одна строка `files`; только обычные файлы строго внутри UPLOAD_DIR. */
async function removeUnreferenced(relPaths: readonly string[]): Promise<void> {
  const unique = [...new Set(relPaths)];
  if (unique.length === 0) return;
  const live = new Set((await getDb().select({ path: files.path }).from(files).where(inArray(files.path, unique))).map((r) => r.path));
  for (const rel of unique) {
    if (live.has(rel)) continue;
    const full = await realFileInside(rel);
    if (full) await rm(full, { force: true });
  }
}

/** Полный путь по относительному внутри UPLOAD_DIR; абсолютный, пустой или выходящий за каталог — `null`. */
function lexicalInside(rel: string): string | null {
  if (!rel || path.isAbsolute(rel)) return null;
  const root = path.resolve(config.uploadDir);
  const full = path.resolve(root, rel);
  return full.startsWith(root + path.sep) ? full : null;
}

/** Настоящий путь существующего обычного файла внутри UPLOAD_DIR (ссылки раскрыты); нет файла — `null`, вне каталога — `null` и лог. */
async function realFileInside(rel: string): Promise<string | null> {
  const full = lexicalInside(rel);
  const real = full ? await realpath(full).catch(ifMissing(null)) : null;
  if (full && !real) return null;
  const root = await realpath(config.uploadDir);
  if (!real || !real.startsWith(root + path.sep) || !(await stat(real)).isFile()) {
    logger.error('files.path_outside_upload_dir', { pending: true });
    return null;
  }
  return real;
}

/** Записать новый файл (не перезаписывая) и сбросить на диск вместе с записью каталога. */
async function writeDurably(full: string, data: Uint8Array): Promise<void> {
  const handle = await open(full, 'wx');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await syncDir(path.dirname(full));
}

async function syncDir(dir: string): Promise<void> {
  const handle = await open(dir, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Нет файла (ENOENT) — запасное значение; любая другая ошибка диска прерывает запуск. */
function ifMissing<T>(fallback: T): (error: unknown) => T {
  return (error) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  };
}
