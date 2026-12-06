// Типы ledger («Границы» → ledger). Только типы: файл безопасно импортировать из браузерного кода.
import type { BaseUnit, DocKind, DocStatus, DocType, Id, IsoDateTime, LocalDate, Money, Qty } from '@/domain/platform/types';

export type PhotoRole = 'receipt' | 'invoice' | 'goods' | 'scale' | 'damage';
export const PHOTO_ROLES = ['receipt', 'invoice', 'goods', 'scale', 'damage'] as const satisfies readonly PhotoRole[];
export type PhotoFlag = 'ok' | 'far' | 'unknown';

export type LineInput = {
  productId: Id; qty: Qty; pieces?: number | null; pieceWeights?: Qty[] | null;
  enteredQty?: number | null; enteredUnit?: string | null; pricePerUnit?: Money | null; orderedQty?: Qty | null;
  taskIds?: Id[] | null; requestLineId?: Id | null; workerId?: Id | null; overTaskReason?: string | null;
  priceConfirmed?: boolean; notReceived?: boolean; note?: string | null;
  /** Знак строки у видов с правилом `line` (разделка, выпуск по рецепту): −1 сырьё уходит, +1 результат приходит; у прочих видов пусто. */
  direction?: 1 | -1 | null;
};

export type Carrier = { workerId: Id } | { text: string } | { unsignedReason: string } | null;

export type DocumentDraft = {
  type: DocType; kind: DocKind; status: DocStatus;
  locationId: Id; fromLocationId?: Id | null; toLocationId?: Id | null; supplierId?: Id | null;
  sourceDocumentId?: Id | null; requestId?: Id | null; workerId?: Id | null;
  /** Покупатель отгрузки покупателю (вид sale, модуль sales); у прочих видов пусто. Неизменяемая колонка шапки. */
  customerId?: Id | null;
  carrier?: Carrier;
  invoiceNumber?: string | null; receiptTotal?: Money | null; noReceipt?: boolean; totalMismatchReason?: string | null;
  reasonCode?: string | null; reasonText?: string | null; deliveryDate?: LocalDate | null; deliveryNote?: string | null;
  /** Оплата закупки (таск 14). */
  paymentMethod?: 'advance' | 'debt' | null; paymentLegalEntityId?: Id | null;
  dueAt?: Date | null; withoutTask?: boolean; photos?: { fileId: Id; role: PhotoRole }[];
  lines: LineInput[]; idempotencyKey: string; clientCreatedAt?: IsoDateTime | null;
  /** D03: часы телефона в момент отправки; нет — равно clientCreatedAt (онлайн-формы). */
  clientSentAt?: IsoDateTime | null;
  eventData?: Record<string, unknown>;   // D05: дополнительные данные события created (taskAllocation закупки)
};

/** Поля шапки, которые меняет только новая версия (D01). */
export type HeaderPatch = Partial<Pick<DocumentDraft, 'supplierId' | 'toLocationId' | 'invoiceNumber' | 'receiptTotal' | 'noReceipt'
  | 'totalMismatchReason' | 'deliveryDate' | 'deliveryNote' | 'paymentMethod' | 'paymentLegalEntityId' | 'photos'>>;

/** Шапка версии: значения, действовавшие в этой версии (из `document_events` `revised`, `data.before`). */
export type HeaderSnapshot = { supplierId: Id | null; toLocationId: Id | null; invoiceNumber: string | null; receiptTotal: Money | null;
  noReceipt: boolean; totalMismatchReason: string | null; deliveryDate: LocalDate | null; deliveryNote: string | null;
  paymentMethod: 'advance' | 'debt' | null; paymentLegalEntityId: Id | null };

/** Строка в виде документа; в слепом виде qty, pieces, цены и ordered — null. */
export type DocumentLineView = Omit<LineInput, 'qty'> & { qty: Qty | null; id: Id; productName: string; unit: BaseUnit };
export type DocumentEvent = { at: IsoDateTime; kind: string; actorName: string | null; workerName: string | null;
  fromStatus: DocStatus | null; toStatus: DocStatus | null; reason: string | null };
export type PartyRef = { kind: 'location' | 'supplier'; id: Id; name: string };

export type DocumentView = {
  id: Id; type: DocType; kind: DocKind; number: number; status: DocStatus; revision: number;
  location: { id: Id; name: string }; from: PartyRef | null; to: PartyRef | null;
  author: { userId: Id; name: string }; worker: { id: Id; name: string } | null;
  carrier: { workerName: string; confirmedAt: IsoDateTime } | { text: string } | { unsignedReason: string } | null;
  performedByAdmin: boolean; isBlind: boolean | null;
  invoiceNumber: string | null; receiptTotal: Money | null; noReceipt: boolean; reasonCode: string | null; reasonText: string | null;
  createdAt: IsoDateTime; clientCreatedAt: IsoDateTime | null; clientSentAt: IsoDateTime | null;
  /** D03: сдвиг часов телефона = clientSentAt − created_at, минуты; null — нет clientCreatedAt. */
  clockSkewMinutes: number | null;
  /** D03: задержка отправки > OFFLINE_DELAY_MINUTES; recordedOfflineAt = client_created_at − сдвиг (по часам сервера). */
  offline: boolean; recordedOfflineAt: IsoDateTime | null;
  photoFlag: PhotoFlag | null; photos: { fileId: Id; role: PhotoRole }[];
  /** view 'blind': qty, pieces, цены, ordered — null. */
  lines: DocumentLineView[];
  revisions: { revision: number; at: IsoDateTime; by: string; reason: string | null; lines: DocumentLineView[]; header: HeaderSnapshot | null }[];
  events: DocumentEvent[];
  /** Имена поставщиков и точек, на которые ссылаются revisions[].header (supplierId, toLocationId). */
  refNames: Record<Id, string>;
  blind: boolean;
  /** Метки документа (§3, §4, §14): что показать рядом с шапкой. */
  marks: DocumentMarks;
};

export type DocumentMarks = {
  clockSkew: boolean; offline: boolean; photoNotFromCamera: boolean; performedByAdmin: boolean; notBlind: boolean;
  cancelled: boolean; revised: boolean;
};

export type BalanceRow = { productId: Id; productName: string; unit: BaseUnit; qty: Qty; pieces: number | null;
  minQty: Qty | null; belowMin: boolean; negative: boolean };
