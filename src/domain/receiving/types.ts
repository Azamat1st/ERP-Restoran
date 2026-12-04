// Типы receiving («Границы» → receiving). Только типы: безопасно для браузера.
import type { PackUnit } from '@/domain/catalog/types';
import type { BaseUnit, DocKind, Id, IsoDateTime, Money, Qty } from '@/domain/platform/types';

/** Строка слепого листа: число или «Не пришло»; lineId null — товар сверх списка («+ Товар»). */
export type ReceiptLineInput = { lineId: Id | null; productId: Id; qty: number | null; unit?: string | null; pieces?: number | null;
  pieceWeights?: Qty[] | null; notReceived?: boolean; note?: string | null; photoIds?: Id[] };
export type PartyName = { kind: 'supplier' | 'location'; name: string };
export type AwaitingItem = { documentId: Id; type: 'purchase' | 'transfer'; kind: DocKind; number: number; from: PartyName | null;
  sentAt: IsoDateTime; dueAt: IsoDateTime; overdue: boolean; lineCount: number; stage: 'count' | 'invoice'; receiptId: Id | null };
export type BlindSheet = { documentId: Id; number: number; type: 'purchase' | 'transfer'; kind: DocKind; from: PartyName | null; needsInvoice: boolean;
  lines: { lineId: Id; productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean; packUnits: PackUnit[] }[] };
/** Шаг «Накладная»: подсказка — заказанное и согласованная цена (факт уже зафиксирован). */
export type InvoiceSheet = { receiptId: Id; incomingDocumentId: Id; number: number; from: PartyName | null;
  lines: { incomingLineId: Id | null; productId: Id; productName: string; unit: BaseUnit; orderedQty: Qty | null; agreedPrice: Money | null; receivedQty: Qty }[] };
export type ComparisonStatus = 'match' | 'within_tolerance' | 'discrepancy';
/** Строка сравнения, как её считает домен. */
export type ComparisonLineFull = { productId: Id; productName: string; unit: BaseUnit; ordered: Qty | null; expected: Qty; received: Qty;
  diff: Qty; expectedPieces: number | null; receivedPieces: number | null; diffPieces: number | null; withinTolerance: boolean;
  /** Сумма разницы по цене §9 — только админу и закупщику, иначе null. */
  value: Money | null };
/**
 * Строка, которую видит смотрящий. D06: пока пересчёт доступен, принимающая сторона у строк вне допуска получает
 * expected, diff, ordered и штуки ожидания = null — только «расходится — пересчитайте».
 */
export type ComparisonLine = Omit<ComparisonLineFull, 'expected' | 'diff'> & { expected: Qty | null; diff: Qty | null };
export type Comparison = { receiptId: Id; incomingDocumentId: Id; incomingNumber: number; status: ComparisonStatus; lines: ComparisonLine[];
  shortageValue: Money | null; surplusValue: Money | null; canRecount: boolean; recounted: boolean; discrepancyId: Id | null;
  /** D06: строки вне допуска скрыты до пересчёта (принимающая сторона, тот же день). */
  masked: boolean;
  /** false — приёмку выполнил админ («не вслепую»). */
  isBlind: boolean };
export type DiscrepancyResolution = 'supplier_claim' | 'employee_fault' | 'write_off' | 'accept_surplus' | 'accepted';
export type InvoiceLineInput = { productId: Id; incomingLineId: Id | null; invoiceQty: Qty; invoicePrice: Money | null };
export type RecountLineInput = { productId: Id; qty: number | null; unit?: string | null; pieces?: number | null; pieceWeights?: Qty[] | null };
