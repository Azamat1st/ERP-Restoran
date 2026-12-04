// Исправление после приёмки админом (§7, история 37): сборка закупки, ревизия формы, ключ повтора и пересчёт сверки — в домене под блокировкой документа.
import { type DocumentView } from '@/domain/ledger';
import { err, ok } from '@/domain/platform/result';
import type { Ctx, DocStatus, Id, Money, Result } from '@/domain/platform/types';
import { correctPurchaseAfterReceipt } from '@/domain/purchasing/purchases';
import { correctReceipt, type ReceiptLineInput } from '@/domain/receiving';

export type CorrectionKind = 'purchase' | 'receipt';
export type CorrectionLine = { lineId: Id; qty: number | null; pricePerUnit: Money | null; pieces: number | null };
/** expectedRevision — версия документа, на которой открыта форма: другая — CONFLICT «Документ уже изменён — обновите страницу». */
export type CorrectionInput = { idempotencyKey: string; documentId: Id; expectedRevision: number; lines: CorrectionLine[]; reason: string };

const ACCEPTED: DocStatus[] = ['received', 'received_with_discrepancy'];

/** Что админ может исправить на этом документе: принятую закупку (купил сам, заказ) или внесённую приёмку. */
export function correctionKind(doc: Pick<DocumentView, 'type' | 'kind' | 'status'>): CorrectionKind | null {
  if (doc.type === 'purchase' && ACCEPTED.includes(doc.status) && (doc.kind === 'self' || doc.kind === 'supplier_order')) return 'purchase';
  if (doc.type === 'receipt' && doc.status === 'done') return 'receipt';
  return null;
}

function receiptLines(doc: DocumentView, input: CorrectionInput): ReceiptLineInput[] {
  const edits = new Map(input.lines.map((l) => [l.lineId, l]));
  return doc.lines.map((l) => {
    const e = edits.get(l.id);
    const qty = e ? e.qty : l.qty;
    return { lineId: null, productId: l.productId, qty, pieces: e ? e.pieces : (l.pieces ?? null), notReceived: qty === 0 && Boolean(l.notReceived),
      note: l.note ?? null };
  });
}

/** Исправление документа; ответ — куда вернуться (входящий документ, где видна пересчитанная сверка). */
export async function correctDocument(ctx: Ctx, doc: DocumentView, input: CorrectionInput): Promise<Result<{ returnTo: Id }>> {
  const kind = correctionKind(doc);
  if (ctx.actor.role !== 'admin' || !kind) return err('FORBIDDEN', 'errors.forbidden');
  if (kind === 'purchase') {
    const r = await correctPurchaseAfterReceipt(ctx, { idempotencyKey: input.idempotencyKey, documentId: doc.id, expectedRevision: input.expectedRevision,
      lines: input.lines, reason: input.reason });
    return r.ok ? ok({ returnTo: doc.id }) : r;
  }
  const r = await correctReceipt(ctx, { idempotencyKey: input.idempotencyKey, receiptId: doc.id, expectedRevision: input.expectedRevision,
    lines: receiptLines(doc, input), reason: input.reason });
  return r.ok ? ok({ returnTo: r.data.comparison.incomingDocumentId }) : r;
}
