// Сводка карточки разделки и выпуска по рецепту (решение 4.8): отход и нормы разделки; факт против нормы и себестоимость выпуска.
// Деньги — только seesMoney. Допуск отхода — из снимка разделки (на момент записи), у старых записей без него — из настроек.
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { documentEvents, products, workers } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { getDocument, type DocumentView } from '@/domain/ledger';
import { seesMoney } from '@/domain/ledger/access';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { factPctOf, wasteValueOf, type CuttingSnapshot, type CuttingSummary, type ProductionLineView, type ProductionRunSummary,
  type ProductionSnapshot, type ProductionSummary } from './types';

type Snapshots = { cutting?: CuttingSnapshot; production?: ProductionSnapshot };

async function createdData(tx: Tx, documentId: Id): Promise<Snapshots | null> {
  const [created] = await tx.select({ data: documentEvents.data }).from(documentEvents)
    .where(and(eq(documentEvents.documentId, documentId), eq(documentEvents.kind, 'created'))).orderBy(asc(documentEvents.at)).limit(1);
  return (created?.data as Snapshots | null) ?? null;
}

async function cuttingSummary(ctx: Ctx, view: DocumentView, snapshot: CuttingSnapshot): Promise<CuttingSummary> {
  const source = await withTx(async (tx) => {
    const res = await tx.execute(sql`SELECT s.id::text AS id, s.number FROM documents d JOIN documents s ON s.id = d.source_document_id WHERE d.id = ${view.id}::uuid`);
    const row = res.rows[0] as { id: string; number: number } | undefined;
    return row ? { id: row.id, number: Number(row.number) } : null;
  });
  const raw = view.lines.find((l) => l.direction === -1);
  const parts = view.lines.filter((l) => l.direction === 1);
  const withMoney = seesMoney(ctx.actor);
  const normOf = new Map(snapshot.parts.map((p) => [p.productId, p.normPct]));
  const tolerancePct = snapshot.tolerancePct ?? (await getSettings()).thresholds.cuttingWasteTolerancePct;
  return {
    kind: 'cutting', receiptId: source?.id ?? null, receiptNumber: source?.number ?? null,
    rawProductId: snapshot.rawProductId, rawProductName: raw?.productName ?? '', rawQty: snapshot.rawQty,
    partsQty: snapshot.partsQty, wasteQty: snapshot.wasteQty, wastePct: snapshot.wastePct, normWastePct: snapshot.normWastePct, deviation: snapshot.deviation,
    tolerancePct, overTolerance: snapshot.deviation !== null && snapshot.deviation > tolerancePct,
    parts: parts.map((l) => ({ productId: l.productId, productName: l.productName, qty: l.qty ?? 0, factPct: factPctOf(l.qty ?? 0, snapshot.rawQty),
      normPct: normOf.get(l.productId) ?? null, ...(withMoney ? { unitCost: l.pricePerUnit ?? null } : {}) })),
    ...(withMoney ? { rawUnitCost: snapshot.rawPrice, wasteValue: wasteValueOf(snapshot.wasteQty, snapshot.rawPrice) } : {}),
  };
}

/** Факт против нормы по каждой строке сырья; строка нормы, убранная из факта, — с фактом 0. */
async function productionSummary(ctx: Ctx, view: DocumentView, snapshot: ProductionSnapshot): Promise<ProductionRunSummary> {
  const out = view.lines.find((l) => l.direction === 1);
  const raws = view.lines.filter((l) => l.direction === -1);
  const withMoney = seesMoney(ctx.actor);
  const normOf = new Map(snapshot.norm.map((n) => [n.productId, n.qty]));
  const dropped = snapshot.norm.filter((n) => !raws.some((l) => l.productId === n.productId));
  const [names, worker] = await withTx(async (tx) => [
    dropped.length === 0 ? [] : await tx.select({ id: products.id, name: products.name, unit: products.baseUnit }).from(products).where(inArray(products.id, dropped.map((n) => n.productId))),
    out?.workerId ? (await tx.select({ name: workers.fullName }).from(workers).where(eq(workers.id, out.workerId)))[0]?.name ?? null : null,
  ] as const);
  const lines: ProductionLineView[] = [
    ...raws.map((l) => ({ productId: l.productId, productName: l.productName, unit: l.unit, qty: l.qty ?? 0, normQty: normOf.get(l.productId) ?? null,
      ...(withMoney ? { unitCost: l.pricePerUnit ?? null } : {}) })),
    ...names.map((p) => ({ productId: p.id, productName: p.name, unit: p.unit, qty: 0, normQty: normOf.get(p.id) ?? null })),
  ];
  const total = raws.reduce<number | null>((sum, l) => (sum === null || l.pricePerUnit == null ? null : sum + (l.qty ?? 0) * l.pricePerUnit), 0);
  return {
    kind: 'production', recipeId: snapshot.recipeId, productId: out?.productId ?? '', productName: out?.productName ?? '', unit: out?.unit ?? 'pcs',
    outputQty: out?.qty ?? snapshot.outputQty, workerName: worker, lines, costIncomplete: snapshot.costIncomplete,
    ...(withMoney ? { unitCost: out?.pricePerUnit ?? null, totalCost: total === null ? null : Math.round(total),
      missingPrice: raws.filter((l) => l.pricePerUnit == null).map((l) => l.productName) } : {}),
  };
}

/** Сводка документа разделки или выпуска; документ, который роль не видит, или другого вида — NOT_FOUND. */
export async function getProductionSummary(ctx: Ctx, input: { documentId: Id }): Promise<Result<ProductionSummary>> {
  const parsed = z.object({ documentId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const doc = await getDocument(ctx, { id: parsed.data.documentId });
  if (!doc.ok) return doc.error.code === 'FORBIDDEN' ? err('NOT_FOUND') : doc;
  const view = doc.data;
  if (view.type !== 'cutting' && view.type !== 'production') return err('NOT_FOUND');
  const snapshots = await withTx((tx) => createdData(tx, view.id));
  if (view.type === 'cutting' && snapshots?.cutting) return ok(await cuttingSummary(ctx, view, snapshots.cutting));
  if (view.type === 'production' && snapshots?.production) return ok(await productionSummary(ctx, view, snapshots.production));
  return err('NOT_FOUND');
}
