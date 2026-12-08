// Разделка партии мясного цеха (решения 4.5–4.7): сырьё −, части + одним документом `cutting`; цена частей — по весу (В3).
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { products } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import type { Location } from '@/domain/catalog/types';
import { catchFailure, createDocument, DomainFailure, lockDocument, postMovements, type DocumentView, type LineInput } from '@/domain/ledger';
import { afterDecrease, loadProducts, overdraftRefusal, pointOf, replayPosted, type PostedResult } from '@/domain/movement';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { getValuationPrice } from '@/domain/purchasing/prices';
import { raiseCuttingAlert } from './alert';
import { batchOf, meatCexOf } from './batches';
import { EPS, invalid, isoTime, qtySchema, round3, uuid } from './common';
import { CUTTING_PARTS_MAX, cuttingFigures, partUnitCosts, wasteValueOf, type CuttingInput, type CuttingSnapshot } from './types';

const cuttingSchema = z.object({ idempotencyKey: uuid, clientCreatedAt: isoTime, receiptId: uuid.nullable(), rawProductId: uuid, rawQty: qtySchema,
  parts: z.array(z.object({ productId: uuid, qty: qtySchema })).min(1, 'production.cutting.err.noParts').max(CUTTING_PARTS_MAX),
  overdraftConfirmed: z.boolean() });
type Parsed = z.infer<typeof cuttingSchema>;
type Prods = Awaited<ReturnType<typeof loadProducts>>;

/** Сырьё и части — в кг; части разные, не равны сырью и заведены частями этого сырья; Σ частей не больше взятого (решение 4.5, п. 5–6). */
function shapeRefusal(s: Parsed, prods: Prods): Result<never> | null {
  const raw = prods.get(s.rawProductId);
  if (!raw || raw.baseUnit !== 'kg') return invalid({ rawProductId: 'production.cutting.err.onlyKg' });
  const seen = new Set<Id>([s.rawProductId]);
  const fields: Record<string, string> = {};
  s.parts.forEach((p, i) => {
    const part = prods.get(p.productId);
    if (!part || part.baseUnit !== 'kg') fields[`parts.${i}.productId`] = 'production.cutting.err.onlyKg';
    else if (seen.has(p.productId)) fields[`parts.${i}.productId`] = 'production.cutting.err.partRepeat';
    else if (part.cutFromProductId !== s.rawProductId) fields[`parts.${i}.productId`] = 'production.cutting.err.notPart';
    seen.add(p.productId);
  });
  if (Object.keys(fields).length > 0) return invalid(fields);
  const partsQty = round3(s.parts.reduce((sum, p) => sum + p.qty, 0));
  return partsQty > s.rawQty + EPS ? invalid({ parts: 'production.cutting.err.partsOverRaw' }, { partsQty, rawQty: s.rawQty }) : null;
}

/** Нормы выхода на момент записи: все активные части сырья (норма отхода) и норма каждой введённой части. */
async function normsOf(tx: Tx, rawProductId: Id, partIds: Id[]): Promise<{ all: number[]; byPart: Map<Id, number> }> {
  const rows = await tx.select({ id: products.id, pct: products.yieldPct }).from(products)
    .where(and(eq(products.cutFromProductId, rawProductId), eq(products.isActive, true)));
  const all = rows.map((r) => Number(r.pct));
  const own = partIds.length === 0 ? [] : await tx.select({ id: products.id, pct: products.yieldPct }).from(products)
    .where(and(inArray(products.id, partIds), eq(products.cutFromProductId, rawProductId)));
  return { all, byPart: new Map(own.map((r) => [r.id, Number(r.pct)])) };
}

/** Приёмка-источник под FOR UPDATE; нет такого документа — null (VALIDATION batch), прочие сбои уходят дальше. */
async function lockReceipt(tx: Tx, receiptId: Id): Promise<DocumentView | null> {
  try {
    return await lockDocument(tx, receiptId);
  } catch (error) {
    if (error instanceof DomainFailure && error.error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

/** Цена сырья: партия — её цена (проверка остатка партии без потолка); «без партии» — цена оценки на сейчас. */
async function rawPriceOf(tx: Tx, ctx: Ctx, at: Id, s: Parsed, receipt: DocumentView | null): Promise<Result<Money | null>> {
  if (s.receiptId === null) return ok(await getValuationPrice(tx, { productId: s.rawProductId, at: ctx.now }));
  const batch = receipt && receipt.location.id === at ? await batchOf(tx, at, s.receiptId, s.rawProductId) : null;
  if (!batch) return invalid({ receiptId: 'production.cutting.err.batch' });
  if (s.rawQty > batch.remaining + EPS) return invalid({ rawQty: 'production.cutting.err.overBatch' }, { remaining: batch.remaining });
  return ok(batch.price);
}

async function write(tx: Tx, ctx: Ctx, loc: Location, s: Parsed): Promise<Result<PostedResult>> {
  const at = loc.id;
  const prods = await loadProducts(tx, [s.rawProductId, ...s.parts.map((p) => p.productId)]);
  const shape = shapeRefusal(s, prods);
  if (shape) return shape;
  const receipt = s.receiptId === null ? null : await lockReceipt(tx, s.receiptId); // источник первым (порядок блокировок)
  // Дубль запроса ждал блокировку партии, пока первый записывал разделку с тем же ключом, — это повтор, а не «больше остатка партии».
  const replayed = receipt ? await replayPosted(tx, ctx, s.idempotencyKey) : null;
  if (replayed) return replayed;
  const price = await rawPriceOf(tx, ctx, at, s, receipt);
  if (!price.ok) return price;
  const rawLine: LineInput = { productId: s.rawProductId, qty: s.rawQty, enteredQty: s.rawQty, direction: -1, pricePerUnit: price.data };
  const over = await overdraftRefusal(tx, ctx, loc, [rawLine], prods, s.overdraftConfirmed);
  if (over) return over;
  const norms = await normsOf(tx, s.rawProductId, s.parts.map((p) => p.productId));
  const figures = cuttingFigures(s.rawQty, s.parts.map((p) => p.qty), norms.all);
  const partCosts = partUnitCosts(s.rawQty, price.data, s.parts.map((p) => p.qty));
  const { thresholds } = await getSettings();
  const snapshot: CuttingSnapshot = { ...figures, rawProductId: s.rawProductId, rawQty: s.rawQty, rawPrice: price.data,
    parts: s.parts.map((p) => ({ productId: p.productId, normPct: norms.byPart.get(p.productId) ?? null })),
    tolerancePct: thresholds.cuttingWasteTolerancePct };
  const lines: LineInput[] = [rawLine, ...s.parts.map((p, i): LineInput => ({ productId: p.productId, qty: p.qty, enteredQty: p.qty, direction: 1, pricePerUnit: partCosts[i] }))];
  const doc = await createDocument(tx, ctx, { type: 'cutting', kind: null, status: 'posted', locationId: at, sourceDocumentId: s.receiptId,
    lines, idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt, eventData: { cutting: snapshot } });
  if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
  await postMovements(tx, { documentId: doc.id });
  await afterDecrease(tx, ctx, at, [s.rawProductId]);
  if (figures.deviation !== null && figures.normWastePct !== null && figures.deviation > thresholds.cuttingWasteTolerancePct) {
    await raiseCuttingAlert(tx, ctx, { documentId: doc.id, locationId: at, rawProduct: prods.get(s.rawProductId)!.name, rawQty: s.rawQty,
      wastePct: figures.wastePct, normWastePct: figures.normWastePct, deviation: figures.deviation, wasteValue: wasteValueOf(figures.wasteQty, price.data) });
  }
  return ok({ documentId: doc.id, number: doc.number });
}

/** Разделка (R05, R07): приёмщик своего мясного цеха и учредитель; производственный или чужой цех — FORBIDDEN; повтор ключа — replayed. */
export async function recordCutting(ctx: Ctx, input: CuttingInput): Promise<Result<PostedResult>> {
  if (!pointOf(ctx, 'cutting.create')) return err('FORBIDDEN');
  const parsed = cuttingSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const loc = await meatCexOf(tx, ctx);
    if (!loc) return err('FORBIDDEN');
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    return replayed ?? write(tx, ctx, loc, s);
  }));
}
