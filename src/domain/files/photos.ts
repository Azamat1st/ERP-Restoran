// Фото (§14): сохранить, прочитать с проверкой прав, метка времени снимка, уборка сирот.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { and, eq, inArray, lt, notExists, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { documentPhotos, documents, files, hrDocuments, paymentRequests, suggestions } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { isBlindFor } from '@/domain/ledger/access';
import { catchFailure, DomainFailure, fail } from '@/domain/ledger/failure';
import { recountWindowFor } from '@/domain/receiving/window';
import { config, err, logger, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, IsoDateTime, Result, SysCtx } from '@/domain/platform/types';
import { canSeeRequestFile } from '@/domain/payables';
import { openHrFile } from '@/domain/payroll/hr/access';
import { sniffImage, sniffPdf } from './sniff';

export const PHOTO_PURPOSES = ['receipt', 'invoice', 'goods', 'scale', 'damage', 'suggestion', 'z_report', 'hr_document'] as const;
export type PhotoPurpose = (typeof PHOTO_PURPOSES)[number];
export type TakenAtSource = 'exif' | 'file' | 'unknown';
export type StorePhotoInput = { idempotencyKey: string; bytes: Uint8Array; mimeType: string; purpose: PhotoPurpose;
  exifTakenAt: IsoDateTime | null; fileModifiedAt: IsoDateTime | null };
export type StoredPhoto = { fileId: Id; takenAt: IsoDateTime | null; takenAtSource: TakenAtSource };

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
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

/** Внутренняя: фото в транзакции вызывающего (POST /api/purchases — фото и документ одной транзакцией). */
export async function storePhotoInTx(tx: Tx, ctx: Ctx, input: StorePhotoInput): Promise<StoredPhoto> {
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
  const type = sniffImage(data.bytes) ?? (data.purpose === 'hr_document' ? sniffPdf(data.bytes) : null);
  if (!type) throw new DomainFailure({ code: 'VALIDATION', messageKey: 'errors.validation', fields: { file: 'files.badType' } });
  const exifTakenAt = data.exifTakenAt ? new Date(data.exifTakenAt) : null;
  const clientTakenAt = data.fileModifiedAt ? new Date(data.fileModifiedAt) : null;
  const takenAtSource: TakenAtSource = exifTakenAt ? 'exif' : clientTakenAt ? 'file' : 'unknown';
  const month = ctx.now.toISOString().slice(0, 7);
  const relPath = path.join(month, `${randomUUID()}.${type.ext}`);
  await mkdir(path.join(config.uploadDir, month), { recursive: true });
  await writeFile(path.join(config.uploadDir, relPath), data.bytes);
  const [row] = await tx.insert(files).values({
    path: relPath, mime: type.mime, size: data.bytes.length, sha256: createHash('sha256').update(data.bytes).digest('hex'),
    purpose: data.purpose, uploadedBy: ctx.actor.userId, uploadedAt: ctx.now, exifTakenAt, clientTakenAt, takenAtSource,
    idempotencyKey: data.idempotencyKey,
  }).onConflictDoNothing({ target: files.idempotencyKey }).returning();
  if (!row) {
    await rm(path.join(config.uploadDir, relPath), { force: true });
    return storePhotoInTx(tx, ctx, input); // гонка двух одинаковых загрузок: вернётся первая
  }
  return stored(row);
}

/** Команда: JPEG, PNG, WebP, HEIC до 10 МБ, тип по первым байтам, идемпотентно по ключу. */
export async function storePhoto(ctx: Ctx, input: StorePhotoInput): Promise<Result<StoredPhoto>> {
  // Кадровые файлы кладёт только модуль payroll/hr: у него проверка права и привязка к сотруднику.
  if (input.purpose === 'hr_document') return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => ok(await storePhotoInTx(tx, ctx, input))));
}

/** Админ, загрузивший, люди точек документа с этим фото; фото предложения — админ и автор (§14). */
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
  return ok({ stream: Readable.toWeb(createReadStream(fullPath)) as ReadableStream, mimeType: file.mime, size: info.size, isSensitive: file.purpose === 'hr_document' });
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

/** Ежедневная проверка: фото без документа и без предложения старше суток удаляются с диска и из базы. */
export async function deleteOrphanPhotos(sys: SysCtx): Promise<{ deleted: number }> {
  const cutoff = new Date(sys.now.getTime() - ORPHAN_AGE_MS);
  const orphans = await getDb().delete(files).where(and(lt(files.uploadedAt, cutoff),
    notExists(getDb().select({ one: sql`1` }).from(documentPhotos).where(eq(documentPhotos.fileId, files.id))),
    notExists(getDb().select({ one: sql`1` }).from(suggestions).where(eq(suggestions.photoFileId, files.id))),
    notExists(getDb().select({ one: sql`1` }).from(hrDocuments).where(eq(hrDocuments.fileId, files.id))),
    notExists(getDb().select({ one: sql`1` }).from(paymentRequests).where(eq(paymentRequests.invoiceFileId, files.id)))))
    .returning({ path: files.path });
  for (const o of orphans) await rm(path.join(config.uploadDir, o.path), { force: true });
  if (orphans.length > 0) logger.info('files.orphans_deleted', { deleted: orphans.length });
  return { deleted: orphans.length };
}
