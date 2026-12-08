// Фото (§14): сохранить, прочитать с проверкой прав, метка времени снимка, уборка сирот.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { and, eq, inArray, lt, notExists, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { documentPhotos, documents, files, hrDocuments, moneyDocPhotos, paymentRequests, suggestions } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { isBlindFor } from '@/domain/ledger/access';
import { catchFailure, DomainFailure, fail } from '@/domain/ledger/failure';
import { recountWindowFor } from '@/domain/receiving/window';
import { config, err, logger, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, IsoDateTime, Result, SysCtx } from '@/domain/platform/types';
import { canSeeShiftFile, shiftFileRefSql } from '@/domain/cash';
import { canSeeRequestFile } from '@/domain/payables';
import { openHrFile } from '@/domain/payroll/hr/access';
import { decryptFile, encryptFile, sealedDigest } from './crypto';
import { sniffImage, sniffPdf } from './sniff';
import { type FileKind, MAX_PHOTO_BYTES, PDF_PHOTO_PURPOSES } from './types';

export const PHOTO_PURPOSES = ['receipt', 'invoice', 'goods', 'scale', 'damage', 'suggestion', 'z_report', 'hr_document'] as const;
export type PhotoPurpose = (typeof PHOTO_PURPOSES)[number];
export type TakenAtSource = 'exif' | 'file' | 'unknown';
export type StorePhotoInput = { idempotencyKey: string; bytes: Uint8Array; mimeType: string; purpose: PhotoPurpose;
  exifTakenAt: IsoDateTime | null; fileModifiedAt: IsoDateTime | null };
export type StoredPhoto = { fileId: Id; takenAt: IsoDateTime | null; takenAtSource: TakenAtSource };

const ORPHAN_AGE_MS = 24 * 3600 * 1000;
const MS_PER_MINUTE = 60_000;

const inputSchema = z.object({
  idempotencyKey: z.string().min(1).max(100),
  bytes: z.instanceof(Uint8Array),
  mimeType: z.string().max(100),
  purpose: z.enum(PHOTO_PURPOSES),
  exifTakenAt: z.iso.datetime({ offset: true }).nullable(),
  fileModifiedAt: z.iso.datetime({ offset: true }).nullable(),
});

const toIso = (d: Date | null) => (d ? d.toISOString() : null);
function stored(row: typeof files.$inferSelect): StoredPhoto {
  const takenAt = row.exifTakenAt ?? row.clientTakenAt;
  return { fileId: row.id, takenAt: toIso(takenAt), takenAtSource: row.takenAtSource };
}

const isPdfPurpose = (purpose: PhotoPurpose) => (PDF_PHOTO_PURPOSES as readonly string[]).includes(purpose);

/** Файлы, записанные на диск в ещё не завершённой транзакции withFilesTx: при откате их строк нет, файлы надо убрать. */
const uncommittedFiles = new WeakMap<Tx, string[]>();

/**
 * Транзакция, в которой пишутся фото и дальше возможен отказ (POST /api/purchases): если она откатилась, файлы, записанные
 * в ней storePhotoInTx, удаляются с диска — иначе остаются без строки в files, и чистка сирот их не найдёт.
 */
export async function withFilesTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const written: string[] = [];
  try {
    return await withTx(async (tx) => {
      uncommittedFiles.set(tx, written);
      return fn(tx);
    });
  } catch (error) {
    const removed = await Promise.allSettled(written.map((relPath) => rm(path.join(config.uploadDir, relPath), { force: true })));
    for (const r of removed) if (r.status === 'rejected') logger.warn('files.rollback_cleanup_failed', { error: r.reason });
    throw error;
  }
}

/**
 * Внутренняя: фото в транзакции вызывающего (POST /api/purchases — фото и документ одной транзакцией). PDF (сигнатура `%PDF-`)
 * принимается, только если вызывающий явно разрешил (`allowPdf`, R48), и у кадровых файлов; закупка не разрешает.
 */
export async function storePhotoInTx(tx: Tx, ctx: Ctx, input: StorePhotoInput, opts: { allowPdf?: boolean } = {}): Promise<StoredPhoto> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    const failed = validationError(parsed.error);
    if (!failed.ok) throw new DomainFailure(failed.error);
  }
  const data = parsed.data!;
  if (data.bytes.length === 0 || data.bytes.length > MAX_PHOTO_BYTES) {
    throw new DomainFailure({ code: 'VALIDATION', messageKey: 'errors.validation', fields: { file: data.bytes.length ? 'files.tooLarge' : 'files.empty' } });
  }
  // Предложения шлют сотрудники, не админ (§4: «Adminga jo'natish» — у админа нет); can() пропускает админа всегда.
  if (data.purpose === 'suggestion' && (ctx.actor.role === 'admin' || !can(ctx.actor, 'feedback.submit'))) fail('FORBIDDEN');
  const [existing] = await tx.select().from(files).where(eq(files.idempotencyKey, data.idempotencyKey));
  if (existing) {
    if (existing.uploadedBy !== ctx.actor.userId) fail('CONFLICT', 'files.idempotencyKeyTaken');
    return stored(existing);
  }
  const allowPdf = opts.allowPdf === true;
  const type = sniffImage(data.bytes) ?? (allowPdf || data.purpose === 'hr_document' ? sniffPdf(data.bytes) : null);
  if (!type) throw new DomainFailure({ code: 'VALIDATION', messageKey: 'errors.validation', fields: { file: allowPdf ? 'files.badTypeOrPdf' : 'files.badType' } });
  const exifTakenAt = data.exifTakenAt ? new Date(data.exifTakenAt) : null;
  const clientTakenAt = data.fileModifiedAt ? new Date(data.fileModifiedAt) : null;
  const takenAtSource: TakenAtSource = exifTakenAt ? 'exif' : clientTakenAt ? 'file' : 'unknown';
  const month = ctx.now.toISOString().slice(0, 7);
  const relPath = path.join(month, `${randomUUID()}.${type.ext}`);
  await mkdir(path.join(config.uploadDir, month), { recursive: true });
  // Кадровые файлы — на диск зашифрованными (R53); size — открытого содержимого, sha256 — HMAC открытого содержимого с ключом.
  const isEncrypted = data.purpose === 'hr_document';
  uncommittedFiles.get(tx)?.push(relPath);
  await writeFile(path.join(config.uploadDir, relPath), isEncrypted ? encryptFile(data.bytes, relPath) : data.bytes);
  const [row] = await tx.insert(files).values({
    path: relPath, mime: type.mime, size: data.bytes.length,
    sha256: isEncrypted ? sealedDigest(data.bytes) : createHash('sha256').update(data.bytes).digest('hex'),
    purpose: data.purpose, uploadedBy: ctx.actor.userId, uploadedAt: ctx.now, exifTakenAt, clientTakenAt, takenAtSource,
    idempotencyKey: data.idempotencyKey, encrypted: isEncrypted,
  }).onConflictDoNothing({ target: files.idempotencyKey }).returning();
  if (!row) {
    await rm(path.join(config.uploadDir, relPath), { force: true });
    return storePhotoInTx(tx, ctx, input, opts); // гонка двух одинаковых загрузок: вернётся первая
  }
  return stored(row);
}

/** Команда: JPEG, PNG, WebP, HEIC до 10 МБ (у Z-отчёта и чека расхода — ещё PDF), тип по первым байтам, идемпотентно по ключу. */
export async function storePhoto(ctx: Ctx, input: StorePhotoInput): Promise<Result<StoredPhoto>> {
  // Кадровые файлы кладёт только модуль payroll/hr: у него проверка права и привязка к сотруднику.
  if (input.purpose === 'hr_document') return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => ok(await storePhotoInTx(tx, ctx, input, { allowPdf: isPdfPurpose(input.purpose) }))));
}

/** Админ, загрузивший, люди точек документа с этим фото; фото предложения — админ и автор (§14); Z и чек смены — кому открыт отчёт дня. */
async function mayRead(ctx: Ctx, file: typeof files.$inferSelect): Promise<boolean> {
  const { actor } = ctx;
  // Кадровый файл: «загрузивший» и «админ» не пропуск — решает право на сотрудника, а открытие пишется в журнал просмотров (M-85).
  if (file.purpose === 'hr_document') return openHrFile(ctx, file.id);
  if (actor.role === 'admin' || file.uploadedBy === actor.userId) return true;
  const db = getDb();
  const [bySuggestion] = await db.select({ one: sql`1` }).from(suggestions).where(and(eq(suggestions.photoFileId, file.id),
    or(eq(suggestions.authorUserId, actor.userId), eq(suggestions.recordedByUserId, actor.userId)))).limit(1);
  if (bySuggestion) return true;
  if (await canSeeRequestFile(ctx, file.id)) return true; // счёт к заявке на оплату: все, кто видит заявку
  if (await canSeeShiftFile(ctx, file.id)) return true; // Z и чек смены: все, кому открыт отчёт дня
  if (!actor.locationId) {
    const [byAuthor] = await db.select({ one: sql`1` }).from(documentPhotos).innerJoin(documents, eq(documents.id, documentPhotos.documentId))
      .where(and(eq(documentPhotos.fileId, file.id), eq(documents.authorUserId, actor.userId))).limit(1);
    return Boolean(byAuthor);
  }
  const locationId = actor.locationId;
  // D04, D06: принимающая сторона входящего не получает его файлы, пока документ для неё слеп — до приёмки и в окне пересчёта,
  // как и списка фото в слепом виде.
  return withTx(async (tx) => {
    const docs = await tx.select({ id: documents.id, type: documents.type, status: documents.status, authorUserId: documents.authorUserId,
      locationId: documents.locationId, toLocationId: documents.toLocationId })
      .from(documentPhotos).innerJoin(documents, eq(documents.id, documentPhotos.documentId))
      .where(and(eq(documentPhotos.fileId, file.id), or(eq(documents.authorUserId, actor.userId), eq(documents.locationId, locationId),
        eq(documents.fromLocationId, locationId), eq(documents.toLocationId, locationId))));
    for (const doc of docs) if (!isBlindFor(actor, doc, await recountWindowFor(tx, doc, ctx.now))) return true;
    return false;
  });
}

export async function readPhoto(ctx: Ctx, input: { fileId: Id }): Promise<Result<{ stream: ReadableStream; mimeType: string; size: number; isSensitive: boolean }>> {
  const parsed = z.object({ fileId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const [file] = await getDb().select().from(files).where(eq(files.id, parsed.data.fileId));
  if (!file) return err('NOT_FOUND');
  if (!(await mayRead(ctx, file))) return err('FORBIDDEN');
  const fullPath = path.join(config.uploadDir, file.path);
  const info = await stat(fullPath).catch(() => null);
  if (!info) {
    logger.error('files.missing_on_disk', { fileId: file.id });
    return err('NOT_FOUND');
  }
  const isSensitive = file.purpose === 'hr_document';
  if (file.encrypted) {
    const plain = await decryptStored(file, fullPath);
    if (!plain) return err('NOT_FOUND'); // подмена или чужой ключ — как пропажа файла, причина в логе
    return ok({ stream: Readable.toWeb(Readable.from([plain])) as ReadableStream, mimeType: file.mime, size: plain.length, isSensitive });
  }
  return ok({ stream: Readable.toWeb(createReadStream(fullPath)) as ReadableStream, mimeType: file.mime, size: info.size, isSensitive });
}

/** Зашифрованный файл целиком в память и расшифровка (AAD — путь); ошибка → лог `files.decrypt_failed` и null. */
async function decryptStored(file: typeof files.$inferSelect, fullPath: string): Promise<Buffer | null> {
  try {
    return decryptFile(await readFile(fullPath), file.path);
  } catch {
    logger.error('files.decrypt_failed', { fileId: file.id });
    return null;
  }
}

/** Внутренняя: вид файлов по `files.mime` — картинка или PDF (карточка отчёта дня, R48). Неизвестных id в ответе нет. */
export async function fileKindsOf(tx: Tx, ids: readonly Id[]): Promise<Record<Id, FileKind>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return {};
  const rows = await tx.select({ id: files.id, mime: files.mime }).from(files).where(inArray(files.id, unique));
  return Object.fromEntries(rows.map((r) => [r.id, r.mime === 'application/pdf' ? 'pdf' : 'image']));
}

/**
 * Внутренняя, единственное правило «файл по id в чужой записи»: только свои загрузки (`files.uploaded_by` — сам актор), любой вид файла.
 * `purposes` — ещё и назначение загрузки. Нет такого файла, чужой или не то назначение — `null`. Его зовут `ownImages` и смена (`cash`).
 */
export async function ownFiles(tx: Tx, ctx: Ctx, ids: readonly Id[], purposes?: readonly PhotoPurpose[]): Promise<{ id: Id; purpose: PhotoPurpose; mime: string }[] | null> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await tx.select({ id: files.id, purpose: files.purpose, uploadedBy: files.uploadedBy, mime: files.mime }).from(files).where(inArray(files.id, unique));
  const fits = (r: (typeof rows)[number]) => r.uploadedBy === ctx.actor.userId && (!purposes || purposes.includes(r.purpose as PhotoPurpose));
  if (rows.length !== unique.length || !rows.every(fits)) return null;
  return rows.map((r) => ({ id: r.id, purpose: r.purpose as PhotoPurpose, mime: r.mime }));
}

/**
 * Внутренняя, единственное правило «файл по id в документе товара» (закупка, приёмка, списание, отгрузка, продажа): `ownFiles` и только
 * картинки (`files.mime` image/*) — карточка рисует их `<img>`, PDF Z-отчёта и чека смены (R48) туда не ложится. Иначе — `null`.
 */
export async function ownImages(tx: Tx, ctx: Ctx, ids: readonly Id[], purposes?: readonly PhotoPurpose[]): Promise<{ id: Id; purpose: PhotoPurpose }[] | null> {
  const own = await ownFiles(tx, ctx, ids, purposes);
  if (!own || !own.every((f) => f.mime.startsWith('image/'))) return null;
  return own.map(({ id, purpose }) => ({ id, purpose }));
}

/** Внутренняя: время снимков против времени операции — дальше окна → far, время неизвестно → unknown (история 34). */
export async function photoTimeFlag(tx: Tx, args: { fileIds: Id[]; operationAt: Date }): Promise<'ok' | 'far' | 'unknown'> {
  if (args.fileIds.length === 0) return 'ok';
  const rows = await tx.select({ exif: files.exifTakenAt, file: files.clientTakenAt }).from(files).where(inArray(files.id, args.fileIds));
  const windowMs = (await getSettings()).thresholds.photoTimeWindowMinutes * MS_PER_MINUTE;
  const times = rows.map((r) => r.exif ?? r.file);
  if (rows.length < args.fileIds.length || times.some((t) => !t)) return 'unknown';
  return times.some((t) => Math.abs(t!.getTime() - args.operationAt.getTime()) > windowMs) ? 'far' : 'ok';
}

/** Ежедневная проверка: фото ни к чему не привязанные (документ, предложение, кадры, заявка, смена или её черновик, денежный документ) старше суток удаляются с диска и из базы. */
export async function deleteOrphanPhotos(sys: SysCtx): Promise<{ deleted: number }> {
  const cutoff = new Date(sys.now.getTime() - ORPHAN_AGE_MS);
  const orphans = await getDb().delete(files).where(and(lt(files.uploadedAt, cutoff),
    notExists(getDb().select({ one: sql`1` }).from(documentPhotos).where(eq(documentPhotos.fileId, files.id))),
    notExists(getDb().select({ one: sql`1` }).from(suggestions).where(eq(suggestions.photoFileId, files.id))),
    notExists(getDb().select({ one: sql`1` }).from(hrDocuments).where(eq(hrDocuments.fileId, files.id))),
    notExists(getDb().select({ one: sql`1` }).from(paymentRequests).where(eq(paymentRequests.invoiceFileId, files.id))),
    // Z-отчёт и чек смены (сданной и из черновика) — правило cash: смена ссылается на файл без внешнего ключа; фото денежного документа — тоже не сироты.
    sql`NOT ${shiftFileRefSql(files.id)}`,
    notExists(getDb().select({ one: sql`1` }).from(moneyDocPhotos).where(eq(moneyDocPhotos.fileId, files.id)))))
    .returning({ path: files.path });
  for (const o of orphans) await rm(path.join(config.uploadDir, o.path), { force: true });
  if (orphans.length > 0) logger.info('files.orphans_deleted', { deleted: orphans.length });
  return { deleted: orphans.length };
}
