// Разделка партии мясного цеха (решения 4.5–4.7): сырьё −, части + одним документом `cutting`; цена частей — по весу (В3).
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { products } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { createDocument, lockDocument, postMovements, type LineInput } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger/failure';
import { EPS, invalid, isoTime, loadLocations, loadProducts, round3, uuid } from '@/domain/movement/common';
import { afterDecrease, overdraftRefusal, pointOf, replayPosted } from '@/domain/movement/stockOps';
import type { PostedResult } from '@/domain/movement/types';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { getValuationPrice } from '@/domain/purchasing/prices';
import { raiseCuttingAlert } from './alert';
import { batchOf, meatCexOf } from './batches';
import { CUTTING_PARTS_MAX, cuttingFigures, partUnitCost, wasteValueOf, type CuttingInput, type CuttingSnapshot } from './types';

const QTY_MAX = 100_000;
const qty = z.number('errors.field.number').finite().positive('errors.field.zero').max(QTY_MAX, 'errors.field.tooLarge');
const cuttingSchema = z.object({ idempotencyKey: uuid, clientCreatedAt: isoTime, receiptId: uuid.nullable(), rawProductId: uuid, rawQty: qty,
  parts: z.array(z.object({ productId: uuid, qty })).min(1, 'production.cutting.err.noParts').max(CUTTING_PARTS_MAX),
  overdraftConfirmed: z.boolean() });
type Parsed = z.infer<typeof cuttingSchema>;
type Prods = Awaited<ReturnType<typeof loadProducts>>;

/** Сырьё и части — в кг; части разные и не равны сырью; Σ частей не больше взятого (решение 4.5, п. 5–6). */
function shapeRefusal(s: Parsed, prods: Prods): Result<never> | null {
  const raw = prods.get(s.rawProductId);
  if (!raw || raw.baseUnit !== 'kg') return invalid({ rawProductId: 'production.cutting.err.onlyKg' });
  const seen = new Set<Id>([s.rawProductId]);
  const fields: Record<string, string> = {};
  s.parts.forEach((p, i) => {
    const part = prods.get(p.productId);
    if (!part || part.baseUnit !== 'kg') fields[`parts.${i}.productId`] = 'production.cutting.err.onlyKg';
    else if (seen.has(p.productId)) fields[`parts.${i}.productId`] = 'production.cutting.err.partRepeat';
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

/** Цена сырья: партия — её цена (проверка остатка партии без потолка); «без партии» — цена оценки на сейчас. */
async function rawPriceOf(tx: Tx, ctx: Ctx, at: Id, s: Parsed): Promise<Result<Money | null>> {
  if (s.receiptId === null) return ok(await getValuationPrice(tx, { productId: s.rawProductId, at: ctx.now }));
  const receipt = await lockDocument(tx, s.receiptId).catch(() => null); // источник первым (порядок блокировок)
  const batch = receipt && receipt.location.id === at ? await batchOf(tx, at, s.receiptId, s.rawProductId) : null;
  if (!batch) return invalid({ receiptId: 'production.cutting.err.batch' });
  if (s.rawQty > batch.remaining + EPS) return invalid({ rawQty: 'production.cutting.err.overBatch' }, { remaining: batch.remaining });
  return ok(batch.price);
}

async function write(tx: Tx, ctx: Ctx, at: Id, s: Parsed): Promise<Result<PostedResult>> {
  const prods = await loadProducts(tx, [s.rawProductId, ...s.parts.map((p) => p.productId)]);
  const shape = shapeRefusal(s, prods);
  if (shape) return shape;
  const price = await rawPriceOf(tx, ctx, at, s);
  if (!price.ok) return price;
  const rawLine: LineInput = { productId: s.rawProductId, qty: s.rawQty, enteredQty: s.rawQty, direction: -1, pricePerUnit: price.data };
  const loc = (await loadLocations(tx, [at])).get(at)!;
  const over = await overdraftRefusal(tx, ctx, loc, [rawLine], prods, s.overdraftConfirmed);
  if (over) return over;
  const norms = await normsOf(tx, s.rawProductId, s.parts.map((p) => p.productId));
  const figures = cuttingFigures(s.rawQty, s.parts.map((p) => p.qty), norms.all);
  const partCost = partUnitCost(s.rawQty, price.data, figures.partsQty);
  const snapshot: CuttingSnapshot = { ...figures, rawProductId: s.rawProductId, rawQty: s.rawQty, rawPrice: price.data,
    parts: s.parts.map((p) => ({ productId: p.productId, normPct: norms.byPart.get(p.productId) ?? null })) };
  const lines: LineInput[] = [rawLine, ...s.parts.map((p): LineInput => ({ productId: p.productId, qty: p.qty, enteredQty: p.qty, direction: 1, pricePerUnit: partCost }))];
  const doc = await createDocument(tx, ctx, { type: 'cutting', kind: null, status: 'posted', locationId: at, sourceDocumentId: s.receiptId,
    lines, idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt, eventData: { cutting: snapshot } });
  await postMovements(tx, { documentId: doc.id });
  await afterDecrease(tx, ctx, at, [s.rawProductId]);
  const { thresholds } = await getSettings();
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
    const at = await meatCexOf(tx, ctx);
    if (!at) return err('FORBIDDEN');
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    return replayed ?? write(tx, ctx, at, s);
  }));
}
