// Выпуск по рецепту (часть A1, решения 5.3–5.4): +выпуск, −сырьё по факту одним документом `production`; норма — в событии.
// Себестоимость единицы = Σ(факт × цена оценки) / сделано; нет цены хотя бы у одной строки — пусто (costIncomplete).
// Количества — в базовой единице товара: упаковка переводится `baseQty` (toBaseQty + qtyError), как у прочих операций точки.
import { z } from 'zod';
import { catchFailure, createDocument, postMovements, type LineInput } from '@/domain/ledger';
import { activeWorkers, afterDecrease, baseQty, loadProducts, overdraftRefusal, pointOf, pointOfType, replayPosted, type PostedResult } from '@/domain/movement';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Location } from '@/domain/catalog/types';
import type { Ctx, Id, Money, Qty, Result } from '@/domain/platform/types';
import { getValuationPrices } from '@/domain/purchasing/prices';
import { invalid, isoTime, qtySchema, unitSchema, uuid } from './common';
import { activeRecipeOf } from './recipes';
import { normQtyOf, RECIPE_LINES_MAX, type ProductionInput, type ProductionSnapshot } from './types';

const runSchema = z.object({ idempotencyKey: uuid, clientCreatedAt: isoTime, recipeId: uuid, outputQty: qtySchema, outputUnit: unitSchema,
  consumption: z.array(z.object({ productId: uuid, qty: qtySchema, unit: unitSchema })).min(1, 'production.run.err.noLines').max(RECIPE_LINES_MAX),
  workerId: uuid.nullish().transform((v) => v ?? null), overdraftConfirmed: z.boolean() });
type Parsed = z.infer<typeof runSchema>;
type Prods = Awaited<ReturnType<typeof loadProducts>>;
/** Выпуск и строки сырья в базовой единице; enteredQty/enteredUnit — как ввёл человек. */
type InBase = { outputQty: Qty; consumption: Pick<LineInput, 'productId' | 'qty' | 'enteredQty' | 'enteredUnit'>[] };

/** Точка выпуска: право production.create на выбранной точке, активный цех вида «производственный»; иначе null → FORBIDDEN. */
async function productionCexOf(tx: Tx, ctx: Ctx): Promise<Location | null> {
  const at = pointOf(ctx, 'production.create');
  if (!at) return null;
  const loc = await pointOfType(tx, at, ['cex']);
  return loc?.cexKind === 'production' ? loc : null;
}

/** Сырьё ≠ выпуску, без повторов; «кто делал» — сотрудник этой точки. */
async function shapeRefusal(tx: Tx, at: Id, s: Parsed, outputId: Id): Promise<Result<never> | null> {
  const fields: Record<string, string> = {};
  const seen = new Set<Id>();
  s.consumption.forEach((l, i) => {
    if (l.productId === outputId) fields[`consumption.${i}.productId`] = 'production.run.err.lineIsOutput';
    else if (seen.has(l.productId)) fields[`consumption.${i}.productId`] = 'production.run.err.lineRepeat';
    seen.add(l.productId);
  });
  if (Object.keys(fields).length > 0) return invalid(fields);
  if (s.workerId && !(await activeWorkers(tx, at)).some((x) => x.id === s.workerId)) return invalid({ workerId: 'production.run.err.worker' });
  return null;
}

/** Количества до записи — по единице товара (шт — целое, до 3 знаков, не 0); ошибка — по полю `outputQty` / `consumption.N.qty`. */
function inBase(s: Parsed, prods: Prods, outputId: Id): Result<InBase> {
  const fields: Record<string, string> = {};
  const out = baseQty(prods.get(outputId)!, { qty: s.outputQty, unit: s.outputUnit });
  if (!out.ok) fields.outputQty = out.key;
  const consumption = s.consumption.flatMap((l, i) => {
    const q = baseQty(prods.get(l.productId)!, l);
    if (!q.ok) fields[`consumption.${i}.qty`] = q.key;
    return q.ok ? [{ productId: l.productId, qty: q.qty, enteredQty: l.qty, enteredUnit: l.unit }] : [];
  });
  return out.ok && Object.keys(fields).length === 0 ? ok({ outputQty: out.qty, consumption }) : invalid(fields);
}

async function write(tx: Tx, ctx: Ctx, loc: Location, s: Parsed): Promise<Result<PostedResult>> {
  const recipe = await activeRecipeOf(tx, s.recipeId);
  if (!recipe) return invalid({ recipeId: 'production.run.err.recipe' });
  const outputId = recipe.row.productId;
  const shape = await shapeRefusal(tx, loc.id, s, outputId);
  if (shape) return shape;
  const prods = await loadProducts(tx, [outputId, ...s.consumption.map((l) => l.productId)]);
  const missing = s.consumption.findIndex((l) => !prods.has(l.productId));
  if (missing >= 0) return invalid({ [`consumption.${missing}.productId`]: 'production.recipe.err.productMissing' });
  const q = inBase(s, prods, outputId);
  if (!q.ok) return q;
  const { outputQty, consumption } = q.data;
  const prices = await getValuationPrices(tx, { productIds: consumption.map((l) => l.productId), at: ctx.now });
  const rawLines: LineInput[] = consumption.map((l) => ({ ...l, direction: -1, pricePerUnit: prices.get(l.productId) ?? null }));
  const over = await overdraftRefusal(tx, ctx, loc, rawLines, prods, s.overdraftConfirmed);
  if (over) return over;
  const total = rawLines.reduce<number | null>((sum, l) => (sum === null || l.pricePerUnit == null ? null : sum + l.qty * l.pricePerUnit), 0);
  const unitCost: Money | null = total === null ? null : Math.round(total / outputQty);
  const snapshot: ProductionSnapshot = { recipeId: s.recipeId, recipeOutputQty: recipe.row.outputQty, outputQty, costIncomplete: unitCost === null,
    norm: recipe.lines.map((l) => ({ productId: l.productId, qty: normQtyOf(l.qty, outputQty, recipe.row.outputQty) })) };
  const outLine: LineInput = { productId: outputId, qty: outputQty, enteredQty: s.outputQty, enteredUnit: s.outputUnit, direction: 1, pricePerUnit: unitCost,
    workerId: s.workerId };
  const doc = await createDocument(tx, ctx, { type: 'production', kind: null, status: 'posted', locationId: loc.id, lines: [outLine, ...rawLines],
    idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt, eventData: { production: snapshot } });
  if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
  await postMovements(tx, { documentId: doc.id });
  await afterDecrease(tx, ctx, loc.id, s.consumption.map((l) => l.productId));
  return ok({ documentId: doc.id, number: doc.number });
}

/** Выпуск по рецепту (R10): приёмщик своего производственного цеха и учредитель за него; мясной или чужой цех — FORBIDDEN; повтор — replayed. */
export async function recordProduction(ctx: Ctx, input: ProductionInput): Promise<Result<PostedResult>> {
  if (!pointOf(ctx, 'production.create')) return err('FORBIDDEN');
  const parsed = runSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const loc = await productionCexOf(tx, ctx);
    if (!loc) return err('FORBIDDEN');
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    return replayed ?? write(tx, ctx, loc, s);
  }));
}
