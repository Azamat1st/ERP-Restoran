// Отмена выдачи, выпуска, списания, возврата поставщику (§7): автор — в окне ownCancelWindowHours (2 ч), кроме выдачи, причина по желанию; админ — всегда, с причиной.
import { z } from 'zod';
import { getSettings } from '@/domain/catalog';
import { cancelDocument, lockDocument, type DocumentView } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger/failure';
import { closeCuttingAlert } from '@/domain/production/alert';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { invalid, uuid } from './common';
import { afterDecrease } from './stockOps';
import { REASON_MIN, RECENT_CANCEL_TYPES } from './types';

const MS_PER_HOUR = 3_600_000;
const cancelSchema = z.object({ documentId: uuid, reason: z.string().trim().max(500).nullish().transform((s) => s ?? ''), closedEditId: uuid.nullish() });

/** Автор в окне (кроме выдачи — она подписана PIN): отменяет сам, причина необязательна. */
function isAuthorInWindow(ctx: Ctx, doc: Pick<DocumentView, 'type' | 'author' | 'createdAt'>, windowHours: number): boolean {
  return doc.author.userId === ctx.actor.userId && doc.type !== 'issue'
    && ctx.now.getTime() - Date.parse(doc.createdAt) <= windowHours * MS_PER_HOUR;
}

/** Кто может отменить: автор в окне — без обязательной причины; админ — всегда, но с причиной; остальные — отказ. */
function cancelRefusal(ctx: Ctx, doc: DocumentView, windowHours: number, reason: string): Result<never> | null {
  if (isAuthorInWindow(ctx, doc, windowHours)) return null;
  if (ctx.actor.role === 'admin') return reason.length < REASON_MIN ? invalid({ reason: 'movement.err.reasonShort' }) : null;
  if (doc.author.userId !== ctx.actor.userId) return err('FORBIDDEN');
  if (doc.type === 'issue') return err('FORBIDDEN', 'movement.cancelRecent.err.adminOnly');
  return err('FORBIDDEN', 'movement.cancelRecent.err.window', { meta: { hours: windowHours } });
}

export type CancelRecordRights = { canCancel: boolean; reasonRequired: boolean };
const NO_CANCEL: CancelRecordRights = { canCancel: false, reasonRequired: false };

/**
 * Что экран показывает по «Отменить запись»: автор в окне — кнопка без обязательной причины, админ — всегда, но с причиной,
 * остальным кнопки нет. Решает всё равно `cancelRecent`: это зеркало для скрытия кнопки, а не вторая проверка.
 */
export function cancelRecordRights(ctx: Ctx, doc: Pick<DocumentView, 'type' | 'status' | 'author' | 'createdAt'>, windowHours: number): CancelRecordRights {
  if (!(RECENT_CANCEL_TYPES as readonly string[]).includes(doc.type) || doc.status !== 'posted') return NO_CANCEL;
  if (isAuthorInWindow(ctx, doc, windowHours)) return { canCancel: true, reasonRequired: false };
  return ctx.actor.role === 'admin' ? { canCancel: true, reasonRequired: true } : NO_CANCEL;
}

/** Отмена пишет обратные движения текущей версии и ставит cancelled; отмена выпуска уменьшает остаток цеха → проверка минимума. */
export async function cancelRecent(ctx: Ctx, input: { documentId: Id; reason?: string | null; closedEditId?: Id | null }): Promise<Result<void>> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { thresholds } = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const doc = await lockDocument(tx, parsed.data.documentId);
    if (!(RECENT_CANCEL_TYPES as readonly string[]).includes(doc.type)) return err('NOT_FOUND');
    if (doc.status !== 'posted') return err('CONFLICT', 'ledger.statusChanged', { meta: { status: doc.status } });
    const refused = cancelRefusal(ctx, doc, thresholds.ownCancelWindowHours, parsed.data.reason);
    if (refused) return refused;
    await cancelDocument(tx, ctx, { documentId: doc.id, reason: parsed.data.reason, closedEditId: parsed.data.closedEditId });
    if (doc.type === 'cutting') await closeCuttingAlert(tx, ctx, doc.id);
    await afterDecrease(tx, ctx, doc.location.id, doc.lines.map((l) => l.productId));
    return ok(undefined);
  }));
}
