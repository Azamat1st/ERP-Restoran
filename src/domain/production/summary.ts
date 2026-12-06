// Сводка карточки разделки (решение 4.8): отход, норма, отклонение, факт и норма по каждой части; деньги — только seesMoney.
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { documentEvents } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { getDocument } from '@/domain/ledger';
import { seesMoney } from '@/domain/ledger/access';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { factPctOf, wasteValueOf, type CuttingSnapshot, type ProductionSummary } from './types';

/** Сводка документа разделки; документ, который роль не видит, или другого вида — NOT_FOUND. */
export async function getProductionSummary(ctx: Ctx, input: { documentId: Id }): Promise<Result<ProductionSummary>> {
  const parsed = z.object({ documentId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const doc = await getDocument(ctx, { id: parsed.data.documentId });
  if (!doc.ok) return doc.error.code === 'FORBIDDEN' ? err('NOT_FOUND') : doc;
  if (doc.data.type !== 'cutting') return err('NOT_FOUND');
  const view = doc.data;
  const [snapshot, source] = await withTx(async (tx) => {
    const [created] = await tx.select({ data: documentEvents.data }).from(documentEvents)
      .where(and(eq(documentEvents.documentId, view.id), eq(documentEvents.kind, 'created'))).orderBy(asc(documentEvents.at)).limit(1);
    const res = await tx.execute(sql`SELECT s.id::text AS id, s.number FROM documents d JOIN documents s ON s.id = d.source_document_id
      WHERE d.id = ${view.id}::uuid`);
    const row = res.rows[0] as { id: string; number: number } | undefined;
    return [(created?.data as { cutting?: CuttingSnapshot } | null)?.cutting ?? null, row ? { id: row.id, number: Number(row.number) } : null] as const;
  });
  if (!snapshot) return err('NOT_FOUND');
  const raw = view.lines.find((l) => l.direction === -1);
  const parts = view.lines.filter((l) => l.direction === 1);
  const withMoney = seesMoney(ctx.actor);
  const normOf = new Map(snapshot.parts.map((p) => [p.productId, p.normPct]));
  const { thresholds } = await getSettings();
  const tolerancePct = thresholds.cuttingWasteTolerancePct;
  return ok({
    kind: 'cutting', receiptId: source?.id ?? null, receiptNumber: source?.number ?? null,
    rawProductId: snapshot.rawProductId, rawProductName: raw?.productName ?? '', rawQty: snapshot.rawQty,
    partsQty: snapshot.partsQty, wasteQty: snapshot.wasteQty, wastePct: snapshot.wastePct, normWastePct: snapshot.normWastePct, deviation: snapshot.deviation,
    tolerancePct, overTolerance: snapshot.deviation !== null && snapshot.deviation > tolerancePct,
    parts: parts.map((l) => ({ productId: l.productId, productName: l.productName, qty: l.qty ?? 0, factPct: factPctOf(l.qty ?? 0, snapshot.rawQty),
      normPct: normOf.get(l.productId) ?? null, ...(withMoney ? { unitCost: l.pricePerUnit ?? null } : {}) })),
    ...(withMoney ? { rawUnitCost: snapshot.rawPrice, wasteValue: wasteValueOf(snapshot.wasteQty, snapshot.rawPrice) } : {}),
  });
}
