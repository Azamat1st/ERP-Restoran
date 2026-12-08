// «Подтвердить» (§9): факт фиксируется приёмкой, остаток точки растёт на факт; приход без заказа.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { documents, suppliers } from '@/db/schema';
import { raise } from '@/domain/alerts';
import { closeNotReceived } from './notReceived';
import { can } from '@/domain/identity/permissions';
import { catchFailure, createDocument, fail, lockDocument, postMovements, transition, type LineInput } from '@/domain/ledger';
import { ok, validationError, withTx, type Result, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { buildLines } from './lines';
import { alreadyReceived, AWAITING, canReceive, currentLines, type DocRow, mustDoc, needsInvoice, ownPhotos, productsByIds } from './queries';
import { comparisonOf, reconcile } from './reconcile';
import { clientTime, keySchema, photoIdsSchema, receiptLineSchema, uuid } from './schemas';
import type { Comparison, ReceiptLineInput } from './types';

type ConfirmResult = { receiptId: Id; next: 'invoice' | 'result'; comparison: Comparison | null };
const confirmSchema = z.object({ idempotencyKey: keySchema, documentId: uuid, lines: z.array(receiptLineSchema).min(1).max(200),
  photoIds: photoIdsSchema, clientCreatedAt: clientTime });
const unplannedSchema = confirmSchema.omit({ documentId: true }).extend({ supplierId: uuid });

/** Тот же ключ от того же человека — прежний результат (история 48). */
async function replay(tx: Tx, ctx: Ctx, key: string, sourceId: Id | null): Promise<Result<ConfirmResult> | null> {
  const [prev] = await tx.select().from(documents).where(eq(documents.idempotencyKey, key));
  if (!prev) return null;
  if (prev.authorUserId !== ctx.actor.userId || prev.type !== 'receipt' || (sourceId && prev.sourceDocumentId !== sourceId)) {
    fail('CONFLICT', 'ledger.idempotencyKeyTaken');
  }
  const next = prev.status === 'awaiting_invoice' ? 'invoice' : 'result';
  return { ok: true, data: { receiptId: prev.id, next, comparison: next === 'result' ? await comparisonOf(tx, ctx, prev) : null }, replayed: true };
}

/** Каждая строка документа — в листе; строки сверх списка — с lineId null. */
function checkCoverage(docLines: { id: Id; productId: Id }[], lines: ReceiptLineInput[]): void {
  const byId = new Map(docLines.map((l) => [l.id, l.productId]));
  const given = lines.filter((l) => l.lineId !== null);
  const wrong = given.some((l) => byId.get(l.lineId!) !== l.productId) || new Set(given.map((l) => l.lineId)).size !== given.length;
  if (wrong || given.length !== docLines.length) fail('VALIDATION', 'errors.validation', { fields: { lines: 'receiving.err.lineMissing' } });
}

async function receiptPhotos(tx: Tx, ctx: Ctx, input: { photoIds: Id[]; lines: ReceiptLineInput[] }) {
  return ownPhotos(tx, ctx, [...input.photoIds, ...input.lines.flatMap((l) => l.photoIds ?? [])]);
}

async function createReceipt(tx: Tx, ctx: Ctx, args: { incoming: DocRow; locationId: Id; lines: LineInput[]; key: string; clientCreatedAt: string;
  photos: Awaited<ReturnType<typeof receiptPhotos>> }) {
  const awaitingInvoice = needsInvoice(args.incoming);
  const receipt = await createDocument(tx, ctx, { type: 'receipt', kind: null, status: awaitingInvoice ? 'awaiting_invoice' : 'done',
    locationId: args.locationId, fromLocationId: args.incoming.fromLocationId, supplierId: args.incoming.supplierId, sourceDocumentId: args.incoming.id,
    lines: args.lines, photos: args.photos, idempotencyKey: args.key, clientCreatedAt: args.clientCreatedAt });
  await postMovements(tx, { documentId: receipt.id, at: ctx.now });
  return { receipt: await mustDoc(tx, receipt.id), awaitingInvoice };
}

/** Команда принимающего: слепой подсчёт → приёмка; у «купил сам» и отгрузок — сразу результат, у заказа — шаг «Накладная». */
export async function confirmReceipt(ctx: Ctx, input: { idempotencyKey: string; documentId: Id; lines: ReceiptLineInput[]; photoIds: Id[];
  clientCreatedAt: string }): Promise<Result<ConfirmResult>> {
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data as typeof parsed.data & { lines: ReceiptLineInput[] };
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replay(tx, ctx, p.idempotencyKey, p.documentId);
    if (replayed) return replayed;
    await lockDocument(tx, p.documentId);
    // Двойное нажатие: вторая попытка ждала блокировку, пока первая записывала приёмку с тем же ключом — это повтор, а не «Уже принято».
    const replayedAfterLock = await replay(tx, ctx, p.idempotencyKey, p.documentId);
    if (replayedAfterLock) return replayedAfterLock;
    const incoming = await mustDoc(tx, p.documentId);
    if (incoming.type !== 'purchase' && incoming.type !== 'transfer') fail('NOT_FOUND');
    if (!canReceive(ctx, incoming)) fail('FORBIDDEN');
    if (!AWAITING.includes(incoming.status)) await alreadyReceived(tx, incoming);
    const docLines = await currentLines(tx, incoming);
    checkCoverage(docLines, p.lines);
    const products = await productsByIds(tx, [...docLines.map((l) => l.productId), ...p.lines.map((l) => l.productId)]);
    const lines = buildLines(products, p.lines);
    const photos = await receiptPhotos(tx, ctx, p);
    const { receipt, awaitingInvoice } = await createReceipt(tx, ctx, { incoming, locationId: ctx.actingLocationId!, lines, key: p.idempotencyKey,
      clientCreatedAt: p.clientCreatedAt, photos });
    await closeNotReceived(tx, ctx, incoming.id, 'receiving.alert.received');
    if (awaitingInvoice) {
      await transition(tx, ctx, { documentId: incoming.id, from: AWAITING, to: 'received', event: 'received', data: { receiptId: receipt.id } });
      return ok({ receiptId: receipt.id, next: 'invoice' as const, comparison: null });
    }
    return ok({ receiptId: receipt.id, next: 'result' as const, comparison: await reconcile(tx, ctx, { receipt, mode: 'confirm' }) });
  }));
}

/** Приход без заказа (история 57): закупка unplanned от принимающего + приёмка; дальше — накладная; тревога админам. */
export async function receiveUnplanned(ctx: Ctx, input: { idempotencyKey: string; supplierId: Id; lines: ReceiptLineInput[]; photoIds: Id[];
  clientCreatedAt: string }): Promise<Result<{ receiptId: Id; purchaseId: Id; next: 'invoice' }>> {
  const loc = ctx.actingLocationId;
  if (!loc || !can(ctx.actor, 'receipt.confirm', { locationId: loc })) return { ok: false, error: { code: 'FORBIDDEN', messageKey: 'errors.forbidden' } };
  const parsed = unplannedSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data as typeof parsed.data & { lines: ReceiptLineInput[] };
  return catchFailure(() => withTx(async (tx) => {
    const prior = async () => {
      const replayed = await replay(tx, ctx, p.idempotencyKey, null);
      return replayed?.ok ? { ok: true as const, data: { receiptId: replayed.data.receiptId, purchaseId: (await mustDoc(tx, replayed.data.receiptId)).sourceDocumentId!, next: 'invoice' as const }, replayed: true } : null;
    };
    const replayed = await prior();
    if (replayed) return replayed;
    const [supplier] = await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.id, p.supplierId));
    if (!supplier) fail('VALIDATION', 'errors.validation', { fields: { supplierId: 'errors.field.invalid' } });
    if (p.lines.some((l) => l.lineId !== null)) fail('VALIDATION', 'errors.validation', { fields: { lines: 'errors.field.invalid' } });
    const lines = buildLines(await productsByIds(tx, p.lines.map((l) => l.productId)), p.lines);
    const photos = await receiptPhotos(tx, ctx, p);
    const purchase = await createDocument(tx, ctx, { type: 'purchase', kind: 'unplanned', status: 'received', locationId: loc, toLocationId: loc,
      supplierId: supplier.id, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, pieces: l.pieces, pricePerUnit: null })),
      idempotencyKey: `${p.idempotencyKey}:unplanned`, clientCreatedAt: p.clientCreatedAt });
    // Дубль запроса: второй ждал на ключе закупки, пока первый записывал её и приёмку, — это повтор, второй раз товар не приходуется.
    if (purchase.replayed) return (await prior()) ?? fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    const { receipt } = await createReceipt(tx, ctx, { incoming: await mustDoc(tx, purchase.id), locationId: loc, lines, key: p.idempotencyKey,
      clientCreatedAt: p.clientCreatedAt, photos });
    await raise(tx, { type: 'unplanned_delivery', dedupeKey: `unplanned_delivery:${purchase.id}`, at: ctx.now, locationId: loc, documentId: purchase.id,
      responsibleUserId: ctx.actor.userId, data: { supplier: supplier.name, lineCount: lines.length } });
    return ok({ receiptId: receipt.id, purchaseId: purchase.id, next: 'invoice' as const });
  }));
}
