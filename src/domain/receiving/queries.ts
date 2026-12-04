// Чтение для приёмки и сверки: документы, строки текущих версий, товары, накладная, фото. Только чтение.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { documentLines, documents, files, locations, products, receiptInvoiceLines, receiptInvoices, suppliers, users } from '@/db/schema';
import type { PackUnit } from '@/domain/catalog/types';
import { fail, type LineInput, type PhotoRole } from '@/domain/ledger';
import { toLocationOf } from '@/domain/ledger/access';
import { can } from '@/domain/identity/permissions';
import type { Tx } from '@/domain/platform';
import type { BaseUnit, Ctx, DocStatus, Id, Money, Qty } from '@/domain/platform/types';
import type { PartyName } from './types';
import { latestReceiptFor } from './window';

export { latestReceiptFor, localDate, recountKey } from './window';

export type DocRow = typeof documents.$inferSelect;
export type LineRow = typeof documentLines.$inferSelect;
export type ProductInfo = { id: Id; name: string; baseUnit: BaseUnit; isMeat: boolean; hasPieces: boolean; packUnits: PackUnit[] };
export type Invoice = { id: Id; invoiceNumber: string; lines: { productId: Id; incomingLineId: Id | null; invoiceQty: Qty; invoicePrice: Money | null }[] };

export const AWAITING: DocStatus[] = ['ordered', 'in_transit'];
const INVOICE_KINDS = ['supplier_order', 'unplanned'];
/** У заказа поставщику и прихода без заказа после подсчёта — шаг «Накладная» (§9). */
export const needsInvoice = (doc: Pick<DocRow, 'type' | 'kind'>) => doc.type === 'purchase' && INVOICE_KINDS.includes(doc.kind ?? '');

export async function docRow(tx: Tx, id: Id): Promise<DocRow | null> {
  const [row] = await tx.select().from(documents).where(eq(documents.id, id));
  return row ?? null;
}

export async function mustDoc(tx: Tx, id: Id): Promise<DocRow> {
  const row = await docRow(tx, id);
  if (!row) fail('NOT_FOUND');
  return row;
}

export async function currentLines(tx: Tx, doc: Pick<DocRow, 'id' | 'currentRevision'>): Promise<LineRow[]> {
  return tx.select().from(documentLines)
    .where(and(eq(documentLines.documentId, doc.id), eq(documentLines.revision, doc.currentRevision))).orderBy(documentLines.lineNo);
}

export async function productsByIds(tx: Tx, ids: Id[]): Promise<Map<Id, ProductInfo>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await tx.select({ id: products.id, name: products.name, baseUnit: products.baseUnit, isMeat: products.isMeat,
    hasPieces: products.hasPieces, packUnits: products.packUnits }).from(products).where(inArray(products.id, unique));
  return new Map(rows.map((r) => [r.id, { ...r, baseUnit: r.baseUnit as BaseUnit, packUnits: (r.packUnits ?? []) as PackUnit[] }]));
}

/** Последняя внесённая накладная приёмки. */
export async function latestInvoice(tx: Tx, receiptId: Id): Promise<Invoice | null> {
  const [inv] = await tx.select().from(receiptInvoices).where(eq(receiptInvoices.receiptId, receiptId)).orderBy(desc(receiptInvoices.createdAt)).limit(1);
  if (!inv) return null;
  const lines = await tx.select().from(receiptInvoiceLines).where(eq(receiptInvoiceLines.receiptInvoiceId, inv.id));
  return { id: inv.id, invoiceNumber: inv.invoiceNumber, lines: lines.map((l) => ({ productId: l.productId, incomingLineId: l.incomingLineId,
    invoiceQty: Number(l.invoiceQty), invoicePrice: l.invoicePrice === null ? null : Number(l.invoicePrice) })) };
}

/** «Откуда»: поставщик закупки или точка отгрузки. */
export async function partyOf(tx: Tx, doc: Pick<DocRow, 'supplierId' | 'fromLocationId' | 'type'>): Promise<PartyName | null> {
  if (doc.type === 'purchase' && doc.supplierId) {
    const [s] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, doc.supplierId));
    return s ? { kind: 'supplier', name: s.name } : null;
  }
  if (!doc.fromLocationId) return null;
  const [l] = await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, doc.fromLocationId));
  return l ? { kind: 'location', name: l.name } : null;
}


export async function userName(tx: Tx, userId: Id): Promise<string | null> {
  const [u] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, userId));
  return u?.name ?? null;
}

/** Вторая приёмка: «Уже принято: <кто>, <когда>». */
export async function alreadyReceived(tx: Tx, incoming: DocRow): Promise<never> {
  if (incoming.status === 'cancelled') fail('CONFLICT', 'receiving.err.cancelled', { status: incoming.status });
  const receipt = await latestReceiptFor(tx, incoming.id);
  return fail('CONFLICT', 'receiving.err.alreadyReceived', { status: incoming.status,
    by: receipt ? await userName(tx, receipt.authorUserId) : null, at: (receipt?.createdAt ?? incoming.acceptedAt)?.toISOString() ?? null });
}

/**
 * Принимает учётка точки «куда» (у админа — выбранная точка); автор входящего не принимает его (§4, §9).
 * Исключение — приход без заказа: его закупку создаёт сам принимающий (§9).
 */
export function canReceive(ctx: Ctx, incoming: DocRow, locationId: Id | null = toLocationOf(incoming)): boolean {
  const authorUserId = incoming.kind === 'unplanned' ? null : incoming.authorUserId;
  return Boolean(ctx.actingLocationId) && ctx.actingLocationId === locationId
    && can(ctx.actor, 'receipt.confirm', { locationId: ctx.actingLocationId, authorUserId });
}

const ROLE_BY_PURPOSE: Record<string, PhotoRole> = { scale: 'scale', damage: 'damage', invoice: 'invoice', receipt: 'receipt' };

/** Фото — только свои загрузки; роль в документе — по назначению фото (весы, брак, накладная, товар). */
export async function ownPhotos(tx: Tx, ctx: Ctx, ids: Id[], forced?: PhotoRole): Promise<{ fileId: Id; role: PhotoRole }[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await tx.select({ id: files.id, purpose: files.purpose, uploadedBy: files.uploadedBy }).from(files).where(inArray(files.id, unique));
  if (rows.length !== unique.length || rows.some((r) => r.uploadedBy !== ctx.actor.userId)) {
    fail('VALIDATION', 'errors.validation', { fields: { photoIds: 'receiving.err.photoNotYours' } });
  }
  return rows.map((r) => ({ fileId: r.id, role: forced ?? ROLE_BY_PURPOSE[r.purpose] ?? 'goods' }));
}

export async function docPhotos(tx: Tx, docId: Id, revision: number): Promise<{ fileId: Id; role: PhotoRole }[]> {
  const rows = await tx.execute(sql`SELECT file_id::text AS file_id, role FROM document_photos WHERE document_id = ${docId}::uuid AND revision = ${revision}`);
  return (rows.rows as { file_id: string; role: PhotoRole }[]).map((r) => ({ fileId: r.file_id, role: r.role }));
}

export const toLineInput = (l: LineRow): LineInput => ({ productId: l.productId, qty: Number(l.qty), pieces: l.pieces, pieceWeights: l.pieceWeights as number[] | null,
  enteredQty: l.enteredQty === null ? null : Number(l.enteredQty), enteredUnit: l.enteredUnit, pricePerUnit: l.pricePerUnit === null ? null : Number(l.pricePerUnit),
  orderedQty: l.orderedQty === null ? null : Number(l.orderedQty), taskIds: l.taskIds as Id[] | null, requestLineId: l.requestLineId, workerId: l.workerId,
  overTaskReason: l.overTaskReason, priceConfirmed: l.priceConfirmed, notReceived: l.notReceived, note: l.note });
