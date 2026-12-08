// POST /api/purchases (§15, «Границы»): фото и закупка одной транзакцией, идемпотентно по ключу закупки,
// фото — по "<key>:<n>". Отказ закупки откатывает и фото: ни документа, ни строк files, ни файлов на диске (withFilesTx).
import { randomUUID } from 'node:crypto';
import { catchFailure } from '@/domain/ledger';
import { storePhotoInTx, withFilesTx } from '@/domain/files';
import { can } from '@/domain/identity/permissions';
import { err } from '@/domain/platform';
import type { Ctx, Id, IsoDateTime, Result } from '@/domain/platform/types';
import { preparePurchase, replayPurchase, submitInTx } from './purchases';
import type { PurchaseInput, SubmitPurchaseResult } from './types';

export type PurchasePhotoUpload = { n: number; bytes: Uint8Array; mimeType: string; role: 'receipt' | 'invoice' | 'goods';
  exifTakenAt: IsoDateTime | null; fileModifiedAt: IsoDateTime | null };

/** Отказ внутри транзакции: бросается, чтобы откатить уже записанные фото, и возвращается как есть. */
class Rollback extends Error {
  constructor(readonly result: Result<never>) {
    super('purchase rejected');
  }
}

const LOCAL_PREFIX = 'local:';

export async function submitPurchaseWithPhotos(ctx: Ctx, input: { payload: PurchaseInput; photos: PurchasePhotoUpload[] }):
  Promise<Result<SubmitPurchaseResult>> {
  if (!can(ctx.actor, 'purchase.create')) return err('FORBIDDEN');
  const key = typeof input.payload?.idempotencyKey === 'string' ? input.payload.idempotencyKey : '';
  if (!key) return err('VALIDATION', 'errors.validation', { fields: { idempotencyKey: 'errors.field.required' } });
  // Повтор ключа — раньше остальных проверок: ответ на первую отправку мог не дойти до телефона, а справочник с тех пор изменился.
  const replayed = await replayPurchase(ctx, key);
  if (replayed) return replayed;
  // Справочники и вход проверяются до транзакции: вместо "local:<n>" — временные id, после записи фото их сменят настоящие.
  const placeholder = new Map(input.photos.map((ph) => [`${LOCAL_PREFIX}${ph.n}`, randomUUID()]));
  const photos = (Array.isArray(input.payload.photos) ? input.payload.photos : [])
    .map((p) => ({ ...p, fileId: placeholder.get(p.fileId) ?? p.fileId }));
  const prep = await preparePurchase(ctx, { ...input.payload, photos });
  if (!prep.ok) return prep;
  try {
    return await catchFailure(() => withFilesTx(async (tx) => {
      const stored = new Map<string, Id>();
      for (const ph of input.photos) {
        const saved = await storePhotoInTx(tx, ctx, { idempotencyKey: `${key}:${ph.n}`, bytes: ph.bytes, mimeType: ph.mimeType,
          purpose: ph.role, exifTakenAt: ph.exifTakenAt, fileModifiedAt: ph.fileModifiedAt });
        stored.set(placeholder.get(`${LOCAL_PREFIX}${ph.n}`)!, saved.fileId);
      }
      const p = { ...prep.data.p, photos: prep.data.p.photos.map((ph) => ({ ...ph, fileId: stored.get(ph.fileId) ?? ph.fileId })) };
      const result = await submitInTx(tx, ctx, { ...prep.data, p });
      if (!result.ok) throw new Rollback(result);
      return result;
    }));
  } catch (error) {
    if (error instanceof Rollback) return error.result;
    throw error;
  }
}
