// Списание (§10): любая точка, своя; причина, фото обязательно (§14). У ресторана и Маркета — запись для учредителей без остатка.
import { z } from 'zod';
import { createDocument, postMovements } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { invalid, isoTime, optionalText, photosOwned, qtyLineSchema, uuid } from './common';
import { afterDecrease, ANY_POINT, docLines, flagPhotos, overdraftRefusal, pointOf, pointOfType, replayPosted } from './stockOps';
import { REQUEST_LINES_MAX, WRITE_OFF_REASONS, type PostedResult, type WriteOffInput } from './types';

const PHOTOS_MAX = 10;
const writeOffSchema = z.object({ idempotencyKey: uuid, reasonCode: z.enum(WRITE_OFF_REASONS), reasonText: optionalText,
  photoIds: z.array(uuid).max(PHOTOS_MAX), overdraftConfirmed: z.boolean(), clientCreatedAt: isoTime,
  lines: z.array(qtyLineSchema).min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX) });

export async function writeOff(ctx: Ctx, input: WriteOffInput): Promise<Result<PostedResult>> {
  const at = pointOf(ctx, 'write_off.create');
  if (!at) return err('FORBIDDEN');
  const parsed = writeOffSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (s.photoIds.length === 0) return invalid({ photoIds: 'movement.writeOff.err.photoRequired' }); // фото обязательно (§14)
  if (s.reasonCode === 'other' && !s.reasonText) return invalid({ reasonText: 'errors.field.required' });
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    if (replayed) return replayed;
    const loc = await pointOfType(tx, at, ANY_POINT);
    if (!loc) return err('FORBIDDEN');
    if (!(await photosOwned(tx, ctx, s.photoIds))) return invalid({ photoIds: 'movement.err.photoNotYours' });
    const built = await docLines(tx, s.lines);
    if (!built.ok) return built;
    const refused = await overdraftRefusal(tx, ctx, loc, built.data.lines, built.data.prods, s.overdraftConfirmed);
    if (refused) return refused;
    const doc = await createDocument(tx, ctx, { type: 'write_off', kind: null, status: 'posted', locationId: at, fromLocationId: at,
      reasonCode: s.reasonCode, reasonText: s.reasonText, photos: s.photoIds.map((fileId) => ({ fileId, role: 'damage' as const })),
      lines: built.data.lines, idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt });
    if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
    await postMovements(tx, { documentId: doc.id });
    await flagPhotos(tx, doc.id, s.photoIds, s.clientCreatedAt);
    await afterDecrease(tx, ctx, at, built.data.lines.map((l) => l.productId));
    return ok({ documentId: doc.id, number: doc.number });
  }));
}
