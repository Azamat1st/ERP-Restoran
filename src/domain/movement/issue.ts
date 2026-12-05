// Выдача работнику под PIN (§10, истории 68–70): до верного PIN на сервере ничего не пишется, кроме неудачной попытки.
import { z } from 'zod';
import { verifyWorkerPin } from '@/domain/identity/workers';
import { createDocument, postMovements } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { isoTime, qtyLineSchema, uuid } from './common';
import { afterDecrease, docLines, overdraftRefusal, pointOf, pointOfType, replayPosted, STOCK_POINTS } from './stockOps';
import { REQUEST_LINES_MAX, type IssueInput, type PostedResult } from './types';

const PIN_MAX = 12;
const issueSchema = z.object({ idempotencyKey: uuid, workerId: uuid, pin: z.string().max(PIN_MAX), overdraftConfirmed: z.boolean(), clientCreatedAt: isoTime,
  lines: z.array(qtyLineSchema).min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX) });

/**
 * Выдача: склад или цех, работник своей точки подтверждает PIN. Повтор ключа и перерасход проверяются до PIN (попытка не тратится);
 * неверный PIN — Result, транзакция коммитит запись о попытке (5 неудач → блокировка на 15 минут, §5).
 */
export async function issueToWorker(ctx: Ctx, input: IssueInput): Promise<Result<PostedResult>> {
  const at = pointOf(ctx, 'issue.create');
  if (!at) return err('FORBIDDEN');
  const parsed = issueSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    if (replayed) return replayed;
    const loc = await pointOfType(tx, at, STOCK_POINTS);
    if (!loc) return err('FORBIDDEN');
    const built = await docLines(tx, s.lines);
    if (!built.ok) return built;
    const refused = await overdraftRefusal(tx, ctx, loc, built.data.lines, built.data.prods, s.overdraftConfirmed);
    if (refused) return refused;
    const pin = await verifyWorkerPin(tx, ctx, { workerId: s.workerId, pin: s.pin, locationId: at });
    if (!pin.ok) return pin;
    const doc = await createDocument(tx, ctx, { type: 'issue', kind: null, status: 'posted', locationId: at, fromLocationId: at, workerId: pin.data.workerId,
      lines: built.data.lines, idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt,
      eventData: { worker: { workerId: pin.data.workerId, workerName: pin.data.fullName, pinAt: ctx.now.toISOString() } } });
    if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
    await postMovements(tx, { documentId: doc.id });
    await afterDecrease(tx, ctx, at, built.data.lines.map((l) => l.productId));
    return ok({ documentId: doc.id, number: doc.number });
  }));
}
