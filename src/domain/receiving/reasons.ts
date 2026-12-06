// R31 (решение 3 части C): причина расхождения из короткого списка. Выбирают после сравнения, не во время слепого счёта (ADR 0004):
// строки под маской D06 причин не принимают. Решение по расхождению без причин у строк вне допуска не принимается (R31.1).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { discrepancies, discrepancyLines } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger';
import { ok, recordEntityEvent, validationError, withTx, type Result, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { mustDoc, recountKey } from './queries';
import { latestReasons } from './reasonsRead';
import { comparisonOf, isMaskedFor } from './reconcile';
import { uuid } from './schemas';
import { DISCREPANCY_REASONS, type DiscrepancyReasons, type ReasonLineInput } from './types';
import { isRecountWindowOpen } from './window';

type DiscRow = typeof discrepancies.$inferSelect;
const MAX_COMMENT = 500;
const schema = z.object({ discrepancyId: uuid, lines: z.array(z.object({ productId: uuid, reasonCode: z.enum(DISCREPANCY_REASONS) })).min(1).max(200),
  comment: z.string().trim().max(MAX_COMMENT).nullish() });

const same = (a: DiscrepancyReasons, b: DiscrepancyReasons) => a.comment === b.comment
  && Object.keys(a.lines).length === Object.keys(b.lines).length && Object.entries(a.lines).every(([id, code]) => b.lines[id] === code);

/** Причины ставит тот, кто может принимать на точке приёмки; учредитель — как обычно. */
export const canSetReasonsAt = (ctx: Ctx, locationId: Id | null) => can(ctx.actor, 'receipt.confirm', { locationId });

/**
 * Команда: причины строк вне допуска открытого расхождения приёмки. Новые причины ложатся поверх прежних;
 * комментарий — из ввода как есть: «Другое» его требует, без «Другое» он пуст; тот же набор повторно ничего не пишет.
 */
export async function setDiscrepancyReasons(ctx: Ctx, input: { discrepancyId: Id; lines: ReasonLineInput[]; comment?: string | null }): Promise<Result<void>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [d] = await tx.select().from(discrepancies).where(eq(discrepancies.id, p.discrepancyId)).for('update');
    if (!d || d.source !== 'receipt' || !d.receiptId) fail('NOT_FOUND');
    if (!canSetReasonsAt(ctx, d.locationId)) fail('FORBIDDEN');
    if (d.status !== 'open') fail('CONFLICT', 'receiving.err.discrepancyClosed', { status: d.status });
    const comparison = await comparisonOf(tx, ctx, await mustDoc(tx, d.receiptId));
    const settable = new Set(comparison.masked ? [] : comparison.lines.filter((l) => !l.withinTolerance).map((l) => l.productId));
    if (p.lines.some((l) => !settable.has(l.productId))) fail('VALIDATION', 'receiving.err.reasonLine', { fields: { lines: 'receiving.err.reasonLine' } });
    const prev = await latestReasons(tx, d.receiptId);
    const lines = { ...(prev?.lines ?? {}), ...Object.fromEntries(p.lines.map((l) => [l.productId, l.reasonCode])) };
    const hasOther = Object.values(lines).includes('other');
    // Комментарий поясняет «Другое»: прежний не подставляется — иначе он переживал бы очистку поля и смену причины.
    const next: DiscrepancyReasons = { lines, comment: hasOther ? (p.comment || null) : null };
    if (hasOther && !next.comment) fail('VALIDATION', 'errors.validation', { fields: { comment: 'errors.field.required' } });
    if (prev && same(prev, next)) return ok(undefined);
    await recordEntityEvent(tx, ctx, { entity: 'discrepancy', entityId: d.id, kind: 'reason_set',
      data: { lines: Object.entries(next.lines).map(([productId, reasonCode]) => ({ productId, reasonCode })), comment: next.comment } });
    return ok(undefined);
  }));
}

/**
 * Внутренняя (resolveDiscrepancy): у каждой строки вне допуска есть причина. Не требуются причины только у строк, скрытых маской D06
 * от того, кто решает; учредителю и автору входящего маска не действует — у них проверка и в окне пересчёта.
 */
export async function assertReasonsComplete(tx: Tx, ctx: Ctx, d: DiscRow): Promise<void> {
  if (d.source !== 'receipt' || !d.receiptId) return;
  const receipt = await mustDoc(tx, d.receiptId);
  if (!receipt.sourceDocumentId) return;
  const [incoming, recounted, settings] = await Promise.all([mustDoc(tx, receipt.sourceDocumentId), recountKey(tx, receipt.id), getSettings()]);
  const recountPending = isRecountWindowOpen({ receipt, discrepancy: true, recounted: recounted !== null, now: ctx.now, timeZone: settings.timezone });
  if (isMaskedFor(ctx, incoming, recountPending)) return;
  const out = await tx.select({ productId: discrepancyLines.productId }).from(discrepancyLines)
    .where(and(eq(discrepancyLines.discrepancyId, d.id), eq(discrepancyLines.withinTolerance, false)));
  const reasons = await latestReasons(tx, receipt.id);
  // Без поля: карточка тревоги (её не трогаем) поля «причины» не рисует — с полем человек увидел бы только «Проверьте поля».
  if (out.some((l) => !reasons?.lines[l.productId])) fail('VALIDATION', 'receiving.err.reasonsMissing');
}
