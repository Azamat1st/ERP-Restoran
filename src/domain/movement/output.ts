// Выпуск (§10, история 71): только цех; «что получилось и сколько», у строки — необязательно кто делал. Остаток цеха растёт.
import { z } from 'zod';
import { createDocument, postMovements } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { activeWorkers, invalid, isoTime, qtyLineSchema, uuid } from './common';
import { docLines, pointOf, pointOfType, replayPosted } from './stockOps';
import { REQUEST_LINES_MAX, type OutputInput, type PostedResult } from './types';

const outputSchema = z.object({ idempotencyKey: uuid, clientCreatedAt: isoTime,
  lines: z.array(qtyLineSchema.extend({ workerId: uuid.nullish() })).min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX) });

/** Выпуск цеха; возврат неиспользованного сырья от работника записывается выпуском того же товара (§10). */
export async function recordOutput(ctx: Ctx, input: OutputInput): Promise<Result<PostedResult>> {
  const at = pointOf(ctx, 'output.create');
  if (!at) return err('FORBIDDEN');
  const parsed = outputSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    if (replayed) return replayed;
    if (!(await pointOfType(tx, at, ['cex']))) return err('FORBIDDEN');
    const own = new Set((await activeWorkers(tx, at)).map((x) => x.id));
    const badWorker = s.lines.findIndex((l) => l.workerId && !own.has(l.workerId));
    if (badWorker >= 0) return invalid({ [`lines.${badWorker}.workerId`]: 'movement.output.err.worker' });
    const built = await docLines(tx, s.lines);
    if (!built.ok) return built;
    const doc = await createDocument(tx, ctx, { type: 'output', kind: null, status: 'posted', locationId: at, toLocationId: null,
      lines: built.data.lines, idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt });
    if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
    await postMovements(tx, { documentId: doc.id });
    return ok({ documentId: doc.id, number: doc.number });
  }));
}
