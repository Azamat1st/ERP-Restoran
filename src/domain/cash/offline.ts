// Приём смены из очереди телефона (POST /api/shifts, M.3.14): фото, пересчёт закрытия и сдача одним запросом, идемпотентно по `submitKey`.
// Каждый шаг идемпотентен сам по себе (фото — по "<submitKey>:<n>", пересчёт — по сумме, сдача — по ключу), поэтому обрыв посередине
// не страшен: повтор доведёт до конца, а фото без смены уберёт `files.deleteOrphanPhotos`.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { dailyReports, shifts } from '@/db/schema';
import { storePhoto } from '@/domain/files';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, IsoDateTime, Result } from '@/domain/platform/types';
import { countShiftClose, submitShift, type SubmitShiftResult } from './close';
import { canWork } from './shared';

export type ShiftPhotoUpload = { n: number; bytes: Uint8Array; mimeType: string; role: 'z_report' | 'receipt';
  exifTakenAt: IsoDateTime | null; fileModifiedAt: IsoDateTime | null };
/** Тело очереди: фото в строках — "local:<n>". `close` есть, если пересчёт закрытия сделан без сети и сервер его ещё не видел. */
export type ShiftOfflineInput = { shiftId: Id; submitKey: string; lines: Record<string, unknown>[]; diffComment?: string | null;
  clientSubmittedAt?: IsoDateTime | null; close?: { closingCount: number; signer: { workerId: Id; pin: string } } | null };

const LOCAL_PREFIX = 'local:';
const invalid = (field: string, key = 'errors.field.invalid') => err('VALIDATION', 'errors.validation', { fields: { [field]: key } });

/** Права на точку и открытость смены (или прошлая сдача тем же ключом) — до записи фото; решает ту же правду, что `submitShift`, который перепроверит под блокировкой. */
async function checkShiftAccepts(ctx: Ctx, shiftId: Id, submitKey: string): Promise<Result<null>> {
  if (typeof shiftId !== 'string' || !z.string().uuid().safeParse(shiftId).success) return invalid('shiftId');
  return withTx(async (tx) => {
    const [row] = await tx.select({ status: shifts.status, key: shifts.submitKey, locationId: dailyReports.locationId })
      .from(shifts).innerJoin(dailyReports, eq(dailyReports.id, shifts.reportId)).where(eq(shifts.id, shiftId));
    if (!row) return err('NOT_FOUND');
    if (!canWork(ctx, row.locationId)) return err('FORBIDDEN');
    if (row.status === 'open' || (row.status === 'submitted' && row.key === submitKey)) return ok(null);
    return err('CONFLICT', 'cash.err.shiftNotOpen');
  });
}

export async function submitShiftWithPhotos(ctx: Ctx, input: { payload: ShiftOfflineInput; photos: ShiftPhotoUpload[] }): Promise<Result<SubmitShiftResult>> {
  const p = input.payload;
  if (typeof p?.submitKey !== 'string' || !p.submitKey) return invalid('submitKey', 'errors.field.required');
  if (!Array.isArray(p.lines)) return invalid('lines');
  const accepts = await checkShiftAccepts(ctx, p.shiftId, p.submitKey);
  if (!accepts.ok) return accepts;
  const real = new Map<string, Id>();
  for (const ph of input.photos) {
    const saved = await storePhoto(ctx, { idempotencyKey: `${p.submitKey}:${ph.n}`, bytes: ph.bytes, mimeType: ph.mimeType, purpose: ph.role,
      exifTakenAt: ph.exifTakenAt, fileModifiedAt: ph.fileModifiedAt });
    if (!saved.ok) return saved;
    real.set(`${LOCAL_PREFIX}${ph.n}`, saved.data.fileId);
  }
  const lines = p.lines.map((line) => {
    const ref = line.photoFileId;
    return typeof ref === 'string' && ref.startsWith(LOCAL_PREFIX) ? { ...line, photoFileId: real.get(ref) ?? ref } : line;
  });
  if (JSON.stringify(lines).includes(`"${LOCAL_PREFIX}`)) return invalid('photos');
  // пересчёт закрытия сделан без сети: был не позже времени телефона, а не времени, когда очередь дошла
  const clientCountedAt = p.close ? p.clientSubmittedAt ?? null : null;
  if (p.close) {
    const counted = await countShiftClose(ctx, { shiftId: p.shiftId, closingCount: p.close.closingCount, lines: lines as never, signer: p.close.signer, clientCountedAt });
    // смена уже сдана этим же запросом (повтор после обрыва) — пересчёт не нужен, а submitShift ответит прежним итогом
    if (!counted.ok && counted.error.messageKey !== 'cash.err.shiftNotOpen') return counted;
  }
  return submitShift(ctx, { shiftId: p.shiftId, submitKey: p.submitKey, lines: lines as never, diffComment: p.diffComment ?? null,
    clientSubmittedAt: p.clientSubmittedAt ?? null, clientCountedAt });
}
