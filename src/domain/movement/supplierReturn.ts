// Возврат поставщику (§10): склад или цех; поставщик, необязательная ссылка на закупку, причина, фото обязательно (§14).
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { suppliers } from '@/db/schema';
import { createDocument, postMovements } from '@/domain/ledger';
import { recordSupplierReturn } from '@/domain/payables/debts/internal';
import { catchFailure } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { invalid, isoTime, optionalText, photosOwned, qtyLineSchema, uuid } from './common';
import { afterDecrease, docLines, flagPhotos, overdraftRefusal, pointOf, pointOfType, replayPosted, STOCK_POINTS } from './stockOps';
import { REQUEST_LINES_MAX, SUPPLIER_RETURN_REASONS, type PostedResult, type SupplierReturnInput } from './types';

const PHOTOS_MAX = 10;
const returnSchema = z.object({ idempotencyKey: uuid, supplierId: uuid, purchaseDocumentId: uuid.nullable(), reasonCode: z.enum(SUPPLIER_RETURN_REASONS),
  reasonText: optionalText, photoIds: z.array(uuid).max(PHOTOS_MAX),
  overdraftConfirmed: z.boolean(), clientCreatedAt: isoTime, lines: z.array(qtyLineSchema).min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX) });

/** Поставщик активен; закупка (если указана) — этого поставщика, на эту точку и не отменена. */
async function counterparty(tx: Tx, at: Id, supplierId: Id, purchaseId: Id | null): Promise<Result<never> | null> {
  const [sup] = await tx.select({ isActive: suppliers.isActive }).from(suppliers).where(eq(suppliers.id, supplierId));
  if (!sup?.isActive) return invalid({ supplierId: 'errors.field.invalid' });
  if (!purchaseId) return null;
  const found = await tx.execute(sql`SELECT supplier_id::text AS supplier, coalesce(to_location_id, location_id)::text AS dest
    FROM documents WHERE id = ${purchaseId} AND type = 'purchase' AND status <> 'cancelled'`);
  const p = found.rows[0] as { supplier: string | null; dest: string } | undefined;
  return p && p.supplier === supplierId && p.dest === at ? null : invalid({ purchaseDocumentId: 'movement.supplierReturn.err.purchaseMismatch' });
}

export async function returnToSupplier(ctx: Ctx, input: SupplierReturnInput): Promise<Result<PostedResult>> {
  const at = pointOf(ctx, 'supplier_return.create');
  if (!at) return err('FORBIDDEN');
  const parsed = returnSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (s.photoIds.length === 0) return invalid({ photoIds: 'movement.supplierReturn.err.photoRequired' }); // фото обязательно (§14)
  if (s.reasonCode === 'other' && !s.reasonText) return invalid({ reasonText: 'errors.field.required' });
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    if (replayed) return replayed;
    const loc = await pointOfType(tx, at, STOCK_POINTS);
    if (!loc) return err('FORBIDDEN');
    const wrongParty = await counterparty(tx, at, s.supplierId, s.purchaseDocumentId);
    if (wrongParty) return wrongParty;
    if (!(await photosOwned(tx, ctx, s.photoIds))) return invalid({ photoIds: 'movement.err.photoNotYours' });
    const built = await docLines(tx, s.lines);
    if (!built.ok) return built;
    const refused = await overdraftRefusal(tx, ctx, loc, built.data.lines, built.data.prods, s.overdraftConfirmed);
    if (refused) return refused;
    const doc = await createDocument(tx, ctx, { type: 'supplier_return', kind: null, status: 'posted', locationId: at, fromLocationId: at,
      supplierId: s.supplierId, sourceDocumentId: s.purchaseDocumentId, reasonCode: s.reasonCode, reasonText: s.reasonText,
      photos: s.photoIds.map((fileId) => ({ fileId, role: 'damage' as const })), lines: built.data.lines,
      idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt });
    if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
    await postMovements(tx, { documentId: doc.id });
    await recordSupplierReturn(tx, ctx, { documentId: doc.id });
    await flagPhotos(tx, doc.id, s.photoIds, s.clientCreatedAt);
    await afterDecrease(tx, ctx, at, built.data.lines.map((l) => l.productId));
    return ok({ documentId: doc.id, number: doc.number });
  }));
}
