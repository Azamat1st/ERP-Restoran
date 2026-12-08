// Инвентаризация склада и цеха (§10, история 75, 78) и ревизия Маркета (R14–R15): лист без цифр учёта, числа сразу на сервере,
// разница — движениями. У Маркета разница — «продано и потеряно»: без расхождения и тревоги, сумма по цене строки.
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { documents, inventoryCounts, stockMovements } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { QTY_MAX, STOCK_LOCATION_TYPES } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { cancelDocument, createDocument, postMovements, reviseDocument, transition } from '@/domain/ledger';
import { seesMoney as goodsMoney } from '@/domain/ledger/access';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocationType, Money, Result } from '@/domain/platform/types';
import { ensureMinStockTask } from '@/domain/purchasing/minStock';
import { getValuationPrice, getValuationPrices } from '@/domain/purchasing/prices';
import { recordInventoryDifferences, supersedeInventoryDifferences } from '@/domain/receiving/inventory';
import { baseQty, invalid, loadLocations, loadProducts, round3, uuid } from './common';
import { INVENTORY_BLANKS, REASON_MIN, type InventoryCountInput, type InventoryKind, type InventoryResult, type InventorySheet,
  type InventorySheetLine } from './types';

/** Лист: товары с ненулевым остатком или с движением на точке за столько дней (§10). */
const SHEET_WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;
const COUNTS_MAX = 200;
/** Пространство advisory-блокировки «начать инвентаризацию точки» — одна открытая на точку даже при двух одновременных «Начать». */
const START_LOCK_NAMESPACE = 7002;
export const shortageDedupeKey = (discrepancyId: Id) => `inventory_shortage:${discrepancyId}`;

type InventoryRow = typeof documents.$inferSelect;
const seesMoney = (ctx: Ctx) => goodsMoney(ctx.actor);

type Point = { id: Id; type: LocationType };

/** Точка команды — точка с остатком (склад, цех, Маркет), и у роли есть право инвентаризации на ней. */
async function inventoryPoint(tx: Tx, ctx: Ctx): Promise<Point> {
  const loc = ctx.actingLocationId;
  if (!loc || !can(ctx.actor, 'inventory.run', { locationId: loc })) fail('FORBIDDEN');
  const location = (await loadLocations(tx, [loc])).get(loc);
  if (!location || !STOCK_LOCATION_TYPES.includes(location.type)) fail('FORBIDDEN');
  return { id: loc, type: location.type };
}

async function inventoryRow(tx: Tx, inventoryId: Id, lock: 'update' | 'share' | null): Promise<InventoryRow> {
  const q = tx.select().from(documents).where(eq(documents.id, inventoryId));
  const [doc] = lock ? await q.for(lock) : await q;
  if (!doc || doc.type !== 'inventory') fail('NOT_FOUND');
  return doc;
}

async function mustBeAtPoint(tx: Tx, ctx: Ctx, doc: InventoryRow): Promise<void> {
  if ((await inventoryPoint(tx, ctx)).id !== doc.locationId) fail('FORBIDDEN');
}

/** Первая инвентаризация — на точке ещё не было движений (движения отменённых документов в сумме дают ноль и не считаются). */
async function hasLiveMovements(tx: Tx, locationId: Id): Promise<boolean> {
  const [row] = await tx.select({ one: sql`1` }).from(stockMovements).innerJoin(documents, eq(documents.id, stockMovements.documentId))
    .where(and(eq(stockMovements.locationId, locationId), ne(documents.status, 'cancelled'))).limit(1);
  return Boolean(row);
}

/** Есть завершённая (не отменённая) инвентаризация точки. */
async function hasFinishedInventory(tx: Tx, locationId: Id): Promise<boolean> {
  const [row] = await tx.select({ one: sql`1` }).from(documents)
    .where(and(eq(documents.locationId, locationId), eq(documents.type, 'inventory'), eq(documents.status, 'finished'))).limit(1);
  return Boolean(row);
}

/**
 * Вид при «Начать». Маркет: первая завершённая ревизия — «Начальные остатки» (книга Маркета с круга 1 завышена на все продажи),
 * дальше — `shelf_count`. Склад и цех — прежнее правило: без живых движений — «Начальные остатки».
 */
async function kindAt(tx: Tx, point: Point): Promise<InventoryKind> {
  if (point.type === 'market') return (await hasFinishedInventory(tx, point.id)) ? 'shelf_count' : 'opening';
  return (await hasLiveMovements(tx, point.id)) ? 'regular' : 'opening';
}

/** Сколько документов двигали остаток точки после начала подсчёта (кроме самой инвентаризации). */
async function movementsDuringCount(tx: Tx, doc: InventoryRow): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(DISTINCT ${stockMovements.documentId})::int` }).from(stockMovements)
    .where(and(eq(stockMovements.locationId, doc.locationId), gt(stockMovements.at, doc.createdAt), ne(stockMovements.documentId, doc.id)));
  return Number(row?.n ?? 0);
}

/** Строки листа: ненулевой остаток или движение за 90 дней, плюс всё, что уже посчитано или добавлено «+ Товар». Цифр учёта нет. */
async function sheetLines(tx: Tx, doc: InventoryRow, now: Date): Promise<InventorySheetLine[]> {
  const since = new Date(now.getTime() - SHEET_WINDOW_DAYS * DAY_MS);
  const moved = await tx.select({ productId: stockMovements.productId }).from(stockMovements)
    .where(eq(stockMovements.locationId, doc.locationId)).groupBy(stockMovements.productId)
    .having(sql`sum(${stockMovements.qtyDelta}) <> 0 OR sum(${stockMovements.piecesDelta}) <> 0 OR max(${stockMovements.at}) >= ${since}`);
  const counts = await tx.select().from(inventoryCounts).where(eq(inventoryCounts.inventoryId, doc.id));
  const byProduct = new Map(counts.map((c) => [c.productId, c]));
  const products = await loadProducts(tx, [...moved.map((m) => m.productId), ...counts.map((c) => c.productId)]);
  return [...products.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id)).map((p) => {
    const c = byProduct.get(p.id);
    return { productId: p.id, productName: p.name, unit: p.baseUnit, hasPieces: p.hasPieces, packUnits: p.packUnits,
      qty: c?.qty ?? null, pieces: p.hasPieces ? (c?.pieces ?? null) : null };
  });
}

async function sheetOf(tx: Tx, doc: InventoryRow, now: Date): Promise<InventorySheet> {
  return { inventoryId: doc.id, number: doc.number, kind: doc.kind as InventoryKind, status: doc.status as InventorySheet['status'],
    startedAt: doc.createdAt.toISOString(), movementsDuringCount: await movementsDuringCount(tx, doc), lines: await sheetLines(tx, doc, now) };
}

const startSchema = z.object({ idempotencyKey: uuid });

/** «Начать»: документ inventory в counting; первая на точке — «Начальные остатки». Одна открытая на точку, иначе CONFLICT. */
export async function startInventory(ctx: Ctx, input: { idempotencyKey: string }): Promise<Result<InventorySheet>> {
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const point = await inventoryPoint(tx, ctx);
    const loc = point.id;
    // Блокировка — до проверки ключа: дубль запроса ждёт здесь, пока первый начинает подсчёт, и после него видит тот же ключ — это повтор,
    // а не «подсчёт уже идёт».
    await tx.execute(sql`select pg_advisory_xact_lock(${START_LOCK_NAMESPACE}, hashtext(${loc}))`);
    const [prior] = await tx.select().from(documents).where(eq(documents.idempotencyKey, parsed.data.idempotencyKey));
    if (prior) {
      if (prior.authorUserId !== ctx.actor.userId || prior.type !== 'inventory') fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ...ok(await sheetOf(tx, prior, ctx.now)), replayed: true };
    }
    const [open] = await tx.select({ id: documents.id, at: documents.createdAt }).from(documents)
      .where(and(eq(documents.locationId, loc), eq(documents.type, 'inventory'), eq(documents.status, 'counting'))).limit(1);
    if (open) fail('CONFLICT', 'movement.inventory.err.alreadyOpen', { inventoryId: open.id, at: open.at.toISOString() });
    const kind = await kindAt(tx, point);
    const created = await createDocument(tx, ctx, { type: 'inventory', kind, status: 'counting', locationId: loc, lines: [],
      idempotencyKey: parsed.data.idempotencyKey });
    await recordEntityEvent(tx, ctx, { entity: 'inventory_draft', entityId: created.id, kind: 'started', toStatus: 'counting', data: { kind } });
    return ok(await sheetOf(tx, await inventoryRow(tx, created.id, null), ctx.now));
  }));
}

/** Лист инвентаризации для любого устройства точки; админ видит любую. */
export async function getInventory(ctx: Ctx, input: { inventoryId: Id }): Promise<Result<InventorySheet>> {
  const parsed = z.object({ inventoryId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const doc = await inventoryRow(tx, parsed.data.inventoryId, null);
    if (ctx.actor.role !== 'admin') await mustBeAtPoint(tx, ctx, doc);
    return ok(await sheetOf(tx, doc, ctx.now));
  }));
}

const countsSchema = z.object({ inventoryId: uuid, counts: z.array(z.object({ productId: uuid,
  qty: z.number().finite().nonnegative('errors.field.invalid').max(QTY_MAX, 'errors.field.invalid').nullable(),
  unit: z.string().max(60).nullish(), pieces: z.number().int().nonnegative('errors.field.invalid').nullish() })).min(1).max(COUNTS_MAX) });

/** Каждое введённое число — сразу в черновик на сервере (qty: null — строка пустая или только что добавлена «+ Товар»). */
export async function saveInventoryCounts(ctx: Ctx, input: { inventoryId: Id; counts: InventoryCountInput[] }): Promise<Result<{ savedAt: string }>> {
  const parsed = countsSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const doc = await inventoryRow(tx, parsed.data.inventoryId, 'share');
    await mustBeAtPoint(tx, ctx, doc);
    if (doc.status !== 'counting') fail('CONFLICT', 'movement.inventory.err.notCounting', { status: doc.status });
    const latest = new Map(parsed.data.counts.map((c, i) => [c.productId, { ...c, i }]));
    const products = await loadProducts(tx, [...latest.keys()]);
    const rows = [];
    for (const c of latest.values()) {
      const p = products.get(c.productId);
      if (!p) return invalid({ [`counts.${c.i}.productId`]: 'errors.field.invalid' });
      const q = c.qty === null ? null : baseQty(p, { qty: c.qty, unit: c.unit }, true);
      if (q && !q.ok) return invalid({ [`counts.${c.i}.qty`]: q.key });
      rows.push({ inventoryId: doc.id, productId: p.id, qty: q ? q.qty : null, pieces: p.hasPieces ? (c.pieces ?? null) : null,
        countedBy: ctx.actor.userId, updatedAt: ctx.now });
    }
    await tx.insert(inventoryCounts).values(rows).onConflictDoUpdate({ target: [inventoryCounts.inventoryId, inventoryCounts.productId],
      set: { qty: sql`excluded.qty`, pieces: sql`excluded.pieces`, countedBy: sql`excluded.counted_by`, updatedAt: sql`excluded.updated_at` } });
    return ok({ savedAt: ctx.now.toISOString() });
  }));
}

type FinishedLine = InventoryResult['lines'][number] & { price: Money | null };

/** Разница по движениям, которые только что записал ledger: посчитано − остаток в момент завершения (под блокировкой точки). */
async function postedDiffs(tx: Tx, doc: InventoryRow, revision: number, counted: InventorySheetLine[]): Promise<FinishedLine[]> {
  const moves = await tx.select({ productId: stockMovements.productId, qty: stockMovements.qtyDelta, pieces: stockMovements.piecesDelta })
    .from(stockMovements).where(and(eq(stockMovements.documentId, doc.id), eq(stockMovements.revision, revision)));
  const delta = new Map(moves.map((m) => [m.productId, m]));
  return counted.map((l) => {
    const d = delta.get(l.productId);
    const diff = round3(Number(d?.qty ?? 0));
    return { productId: l.productId, productName: l.productName, unit: l.unit, expected: round3(l.qty! - diff), counted: l.qty!, diff,
      diffPieces: l.hasPieces && l.pieces !== null ? Number(d?.pieces ?? 0) : null, value: null, price: null };
  });
}

/** Обычная инвентаризация: строки плюсов и минусов по цене оценки; недостача → тревога inventory_shortage приёмщику точки. */
async function recordDifferences(tx: Tx, ctx: Ctx, doc: InventoryRow, lines: FinishedLine[], movements: number): Promise<FinishedLine[]> {
  const priced: FinishedLine[] = [];
  for (const l of lines) {
    const changed = l.diff !== 0 || (l.diffPieces ?? 0) !== 0;
    const price = changed ? await getValuationPrice(tx, { productId: l.productId, at: ctx.now }) : null;
    priced.push({ ...l, price, value: changed ? (price === null ? null : Math.round(l.diff * price)) : 0 });
  }
  const { discrepancyId } = await recordInventoryDifferences(tx, ctx, { inventoryId: doc.id, locationId: doc.locationId,
    lines: priced.map((l) => ({ productId: l.productId, expectedQty: l.expected, countedQty: l.counted, diffPieces: l.diffPieces, pricePerUnit: l.price })) });
  const short = priced.filter((l) => l.diff < 0 || (l.diffPieces ?? 0) < 0);
  if (discrepancyId && short.length > 0) {
    const byAdmin = ctx.actor.role === 'admin';
    await raise(tx, { type: 'inventory_shortage', dedupeKey: shortageDedupeKey(discrepancyId), at: ctx.now, locationId: doc.locationId,
      documentId: doc.id, responsibleUserId: byAdmin ? null : doc.authorUserId,
      data: { shortageLines: short.length, surplusLines: priced.filter((l) => l.diff > 0 || (l.diffPieces ?? 0) > 0).length,
        shortageValue: sumValues(priced, -1), surplusValue: sumValues(priced, 1), movementsDuringCount: movements, ...(byAdmin ? { notBlind: true } : {}) } });
  }
  return priced;
}

/** Цена оценки каждой посчитанной строки на момент завершения (ревизия Маркета пишет её в строку документа) — одним запросом на лист. */
const linePrices = (tx: Tx, ctx: Ctx, lines: InventorySheetLine[]): Promise<Map<Id, Money | null>> =>
  getValuationPrices(tx, { productIds: lines.map((l) => l.productId), at: ctx.now });

/** Ревизия Маркета: сумма строки = разница × цена строки; расхождения и тревоги нет — решать некому. */
const shelfValued = (lines: FinishedLine[], prices: Map<Id, Money | null>): FinishedLine[] => lines.map((l) => {
  const price = prices.get(l.productId) ?? null;
  return { ...l, price, value: l.diff === 0 ? 0 : price === null ? null : Math.round(l.diff * price) };
});

const sumValues = (lines: { value: Money | null }[], sign: 1 | -1) =>
  lines.reduce((s, l) => s + (l.value !== null && l.value * sign > 0 ? Math.abs(l.value) : 0), 0);

const finishSchema = z.object({ inventoryId: uuid, blanks: z.enum(INVENTORY_BLANKS) });

/** «Завершить»: пустые строки — блокировать или оставить учёт как есть; разница проводится движениями. */
export async function finishInventory(ctx: Ctx, input: { inventoryId: Id; blanks: 'block' | 'keep_book' }): Promise<Result<InventoryResult>> {
  const parsed = finishSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { inventoryId, blanks } = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const doc = await inventoryRow(tx, inventoryId, 'update');
    await mustBeAtPoint(tx, ctx, doc);
    if (doc.status !== 'counting') fail('CONFLICT', 'movement.inventory.err.notCounting', { status: doc.status });
    const sheet = await sheetLines(tx, doc, ctx.now);
    const counted = sheet.filter((l) => l.qty !== null);
    const blankCount = sheet.length - counted.length;
    if (blankCount > 0 && blanks === 'block') return err('VALIDATION', 'movement.inventory.err.blanks', { meta: { blanks: blankCount } });
    const movements = await movementsDuringCount(tx, doc);
    const shelf = doc.kind === 'shelf_count';
    const prices = shelf ? await linePrices(tx, ctx, counted) : new Map<Id, Money | null>();
    const { revision } = await reviseDocument(tx, ctx, { documentId: doc.id, reason: null, eventData: { inventoryFinish: true, blanks, blankCount },
      lines: counted.map((l) => ({ productId: l.productId, qty: l.qty!, pieces: l.hasPieces ? l.pieces : null,
        ...(shelf ? { pricePerUnit: prices.get(l.productId) ?? null } : {}) })) });
    await transition(tx, ctx, { documentId: doc.id, from: ['counting'], to: 'finished', event: 'finished', data: { blanks, blankCount, movementsDuringCount: movements } });
    await postMovements(tx, { documentId: doc.id, at: ctx.now });
    const diffs = await postedDiffs(tx, doc, revision, counted);
    const lines = doc.kind === 'regular' ? await recordDifferences(tx, ctx, doc, diffs, movements) : shelf ? shelfValued(diffs, prices) : diffs;
    for (const l of lines.filter((x) => x.diff < 0)) await ensureMinStockTask(tx, ctx, { productId: l.productId, locationId: doc.locationId });
    await recordEntityEvent(tx, ctx, { entity: 'inventory_draft', entityId: doc.id, kind: 'finished', fromStatus: 'counting', toStatus: 'finished',
      data: { blanks, blankCount, movementsDuringCount: movements } });
    const money = seesMoney(ctx) && doc.kind !== 'opening';
    return ok({ inventoryId: doc.id, number: doc.number, kind: doc.kind as InventoryKind, movementsDuringCount: movements,
      blanksKept: blanks === 'keep_book' ? blankCount : 0, lines: lines.map((l) => ({ productId: l.productId, productName: l.productName, unit: l.unit,
        expected: l.expected, counted: l.counted, diff: l.diff, diffPieces: l.diffPieces, value: money ? l.value : null })),
      shortageValue: money && !shelf ? sumValues(lines, -1) : null, surplusValue: money ? sumValues(lines, 1) : null,
      goneValue: money && shelf ? sumValues(lines, -1) : null });
  }));
}

const cancelSchema = z.object({ inventoryId: uuid, reason: z.string().trim().max(500), closedEditId: uuid.nullish() });

/** Отмена: идущую — автор (или админ); завершённую — только админ с причиной; обратные движения, расхождение и тревога снимаются. */
export async function cancelInventory(ctx: Ctx, input: { inventoryId: Id; reason: string; closedEditId?: Id | null }): Promise<Result<void>> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { inventoryId, reason, closedEditId } = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const doc = await inventoryRow(tx, inventoryId, 'update');
    const isAdmin = ctx.actor.role === 'admin';
    if (!isAdmin) await mustBeAtPoint(tx, ctx, doc);
    if (doc.status === 'cancelled') fail('CONFLICT', 'movement.inventory.err.cancelled', { status: doc.status });
    if (doc.status === 'counting' && !isAdmin && doc.authorUserId !== ctx.actor.userId) fail('FORBIDDEN');
    if (doc.status === 'finished' && !isAdmin) fail('FORBIDDEN', 'movement.inventory.err.adminCancels');
    if (doc.status === 'finished' && reason.length < REASON_MIN) return invalid({ reason: 'movement.err.reasonShort' });
    const raised = await tx.select({ productId: stockMovements.productId }).from(stockMovements)
      .where(and(eq(stockMovements.documentId, doc.id), gt(stockMovements.qtyDelta, 0)));
    await cancelDocument(tx, ctx, { documentId: doc.id, reason, closedEditId });
    if (doc.status === 'finished') {
      const discrepancyId = await supersedeInventoryDifferences(tx, ctx, { inventoryId: doc.id, reason });
      if (discrepancyId) await autoClose(tx, { dedupeKey: shortageDedupeKey(discrepancyId), reasonKey: 'movement.inventory.alert.cancelled', at: ctx.now });
    }
    for (const r of raised) await ensureMinStockTask(tx, ctx, { productId: r.productId, locationId: doc.locationId });
    await recordEntityEvent(tx, ctx, { entity: 'inventory_draft', entityId: doc.id, kind: 'cancelled', fromStatus: doc.status, toStatus: 'cancelled',
      reason: reason || null });
    return ok(undefined);
  }));
}
