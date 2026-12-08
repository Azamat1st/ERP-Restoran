// Исправление документа (§7, история 37): сборка, права, ревизия формы, ключ повтора и пересчёт сверки — в домене под блокировкой документа.
// Здесь — только выбор вида и перевод строк формы в команду домена; права ниже — зеркало домена для кнопок, решает всё равно домен.
import { type DocumentView } from '@/domain/ledger';
import { correctTransfer, isSenderSide, type QtyLine } from '@/domain/movement';
import { err, ok } from '@/domain/platform/result';
import type { Ctx, DocStatus, Id, Money, Result } from '@/domain/platform/types';
import { correctPurchaseAfterReceipt } from '@/domain/purchasing/purchases';
import { correctReceipt, type ReceiptLineInput } from '@/domain/receiving';

export type CorrectionKind = 'purchase' | 'receipt' | 'transfer';
export type CorrectionLine = { lineId: Id; qty: number | null; pricePerUnit: Money | null; pieces: number | null };
/** expectedRevision — версия документа, на которой открыта форма: другая — CONFLICT «Документ уже изменён — обновите страницу». */
export type CorrectionInput = { idempotencyKey: string; documentId: Id; expectedRevision: number; lines: CorrectionLine[]; reason: string;
  /** Разрешение правки закрытого месяца (ставит action из `getStockEditState`). */
  closedEditId?: Id | null };
export type TransferRights = { canEdit: boolean; canCancel: boolean; accepted: boolean };

const ACCEPTED: DocStatus[] = ['received', 'received_with_discrepancy'];
const NO_RIGHTS: TransferRights = { canEdit: false, canCancel: false, accepted: false };

/** Что админ может исправить после приёмки: принятую закупку (купил сам, заказ) или внесённую приёмку. */
export function correctionKind(doc: Pick<DocumentView, 'type' | 'kind' | 'status'>): CorrectionKind | null {
  if (doc.type === 'purchase' && ACCEPTED.includes(doc.status) && (doc.kind === 'self' || doc.kind === 'supplier_order')) return 'purchase';
  if (doc.type === 'receipt' && doc.status === 'done') return 'receipt';
  return null;
}

/**
 * Отгрузка и возврат на склад (§7): до приёмки исправляет и отменяет сторона-отправитель (автор, сотрудник точки-отправителя с правом
 * отгрузки) или админ; после приёмки — только админ исправляет, с причиной; отмены после приёмки нет. Принимающая точка кнопок не получает.
 */
export function transferRights(ctx: Ctx, doc: Pick<DocumentView, 'type' | 'status' | 'location' | 'author'>): TransferRights {
  if (doc.type !== 'transfer') return NO_RIGHTS;
  const isAdmin = ctx.actor.role === 'admin';
  if (ACCEPTED.includes(doc.status)) return { canEdit: isAdmin, canCancel: false, accepted: true };
  if (doc.status !== 'in_transit') return NO_RIGHTS;
  const sender = isSenderSide(ctx, doc);
  return { canEdit: sender, canCancel: sender, accepted: false };
}

/** Какую форму исправления открыть этому человеку на этом документе; null — исправлять нечего или нельзя. */
export function correctionFor(ctx: Ctx, doc: DocumentView): CorrectionKind | null {
  if (doc.type === 'transfer') return transferRights(ctx, doc).canEdit ? 'transfer' : null;
  return ctx.actor.role === 'admin' ? correctionKind(doc) : null;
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

/** Строки формы → строки отгрузки в базовой единице; 0 — убрать строку. Ошибки домена по строкам возвращаются к номерам строк формы. */
async function correctTransferLines(ctx: Ctx, doc: DocumentView, input: CorrectionInput): Promise<Result<void>> {
  const products = new Map(doc.lines.map((l) => [l.id, l.productId]));
  const requestLines = new Map(doc.lines.map((l) => [l.id, l.requestLineId ?? null]));
  const bad = input.lines.flatMap((l, i) => (l.qty === null || l.qty < 0 || !products.has(l.lineId) ? [i] : []));
  if (bad.length > 0) return err('VALIDATION', undefined, { fields: Object.fromEntries(bad.map((i) => [`lines.${i}.qty`, 'errors.field.invalid'])) });
  const kept = input.lines.flatMap((l, i) => (l.qty ? [i] : []));
  // Строка заявки едет со строкой формы: у двух строк одного товара домен иначе не узнает, какую из них убрали.
  const lines: (QtyLine & { requestLineId: Id | null })[] = kept.map((i) => ({ productId: products.get(input.lines[i].lineId)!, qty: input.lines[i].qty!,
    unit: null, pieces: input.lines[i].pieces, requestLineId: requestLines.get(input.lines[i].lineId) ?? null }));
  const r = await correctTransfer(ctx, { idempotencyKey: input.idempotencyKey, documentId: doc.id, expectedRevision: input.expectedRevision, lines,
    reason: input.reason.trim() || null, closedEditId: input.closedEditId ?? null });
  if (r.ok || r.error.code !== 'VALIDATION' || !r.error.fields) return r.ok ? ok(undefined) : r;
  const fields = Object.fromEntries(Object.entries(r.error.fields).map(([key, value]) => {
    const m = /^lines\.(\d+)\.(.+)$/.exec(key);
    return [m && kept[Number(m[1])] !== undefined ? `lines.${kept[Number(m[1])]}.${m[2]}` : key, value];
  }));
  return { ...r, error: { ...r.error, fields } };
}

/** Исправление документа; ответ — куда вернуться (документ, где видна пересчитанная сверка). */
export async function correctDocument(ctx: Ctx, doc: DocumentView, input: CorrectionInput): Promise<Result<{ returnTo: Id }>> {
  const kind = correctionFor(ctx, doc);
  if (!kind) return err('FORBIDDEN', 'errors.forbidden');
  if (kind === 'transfer') {
    const r = await correctTransferLines(ctx, doc, input);
    return r.ok ? ok({ returnTo: doc.id }) : r;
  }
  if (kind === 'purchase') {
    const r = await correctPurchaseAfterReceipt(ctx, { idempotencyKey: input.idempotencyKey, documentId: doc.id, expectedRevision: input.expectedRevision,
      lines: input.lines, reason: input.reason });
    return r.ok ? ok({ returnTo: doc.id }) : r;
  }
  const r = await correctReceipt(ctx, { idempotencyKey: input.idempotencyKey, receiptId: doc.id, expectedRevision: input.expectedRevision,
    lines: receiptLines(doc, input), reason: input.reason, closedEditId: input.closedEditId ?? null });
  return r.ok ? ok({ returnTo: r.data.comparison.incomingDocumentId }) : r;
}
