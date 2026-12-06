// Типы модуля movement (§10, «Границы» → movement). Браузерный код импортирует только этот файл.
import type { AlertView } from '@/domain/alerts/types';
import type { Location } from '@/domain/catalog/types';
import type { BaseUnit, Id, IsoDateTime, LocalDate, Qty, RequestStatus } from '@/domain/platform/types';
import type { AwaitingItem } from '@/domain/receiving/types';

export const RETURN_REASONS = ['spoiled', 'defect', 'excess', 'other'] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];
/** Причины, при которых фото обязательно (§10 «Возврат на склад»). */
export const PHOTO_REQUIRED_REASONS: ReturnReason[] = ['spoiled', 'defect'];
export const SHIP_KINDS = ['by_request', 'without_request', 'return'] as const;
export type ShipKind = (typeof SHIP_KINDS)[number];
/** Минимальная длина причины: отгрузка без заявки, «Грузчика нет», «Закрыть остаток», срочность. */
export const REASON_MIN = 3;
export const REQUEST_LINES_MAX = 50;

export type RequestLineState = 'waiting' | 'picking' | 'in_transit' | 'received' | 'at_purchaser' | 'purchased' | 'closed';
export type RequestSource = { kind: 'location'; id: Id; name: string } | { kind: 'purchaser' };

export type RequestLineInput = { productId: Id; qty: number; unit?: string | null };
/** neededBy — «Нужно к» (R25): не раньше сегодня по поясу бизнеса; после создания не меняется. */
export type CreateRequestInput = { idempotencyKey: string; lines: RequestLineInput[]; urgent: boolean; urgentReason: string | null; note: string | null;
  neededBy?: LocalDate | null };
export type CreateRequestResult = { requestId: Id; number: number; routes: { source: RequestSource; lineCount: number }[] };

export type RequestView = { id: Id; number: number; status: RequestStatus; locationId: Id; locationName: string; authorName: string;
  urgent: boolean; urgentReason: string | null; note: string | null; closedReason: string | null; createdAt: IsoDateTime; neededBy: LocalDate | null;
  canCancel: boolean; canClose: boolean;
  /** Ответы закупщика на «Спросить» по просрочке «Нужно к» (request_overdue): кто, что, когда. */
  explanations: { authorName: string; text: string; at: IsoDateTime }[];
  lines: { id: Id; productId: Id; productName: string; unit: BaseUnit; qty: Qty;
    /** null — принимающей стороне, пока по строке есть слепая для неё отгрузка (§4, D06): экран показывает только состояние строки. */
    shippedQty: Qty | null; source: RequestSource; state: RequestLineState }[] };

export type PickList = { requestId: Id; number: number; toLocation: { id: Id; name: string }; urgent: boolean; urgentReason: string | null;
  /** «Нужно к» заявки (R25); `null` — срок не задан. */
  neededBy: LocalDate | null;
  lines: { requestLineId: Id; productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean; packUnits: { name: string; factor: number }[];
    requested: Qty; shipped: Qty; remaining: Qty; bookBalance: Qty | null }[];
  workers: { id: Id; fullName: string }[] };

export type ToPickItem = { requestId: Id; number: number; fromName: string; urgent: boolean; lineCount: number; createdAt: IsoDateTime;
  neededBy: LocalDate | null };
export type MyRequestItem = { requestId: Id; number: number; status: RequestStatus; urgent: boolean; lineCount: number; createdAt: IsoDateTime; updatedAt: IsoDateTime };
export type LocationHome = { location: Location; awaiting: AwaitingItem[]; toPick: ToPickItem[]; myRequests: MyRequestItem[];
  explanationsRequested: AlertView[]; openInventoryId: Id | null; workers: { id: Id; fullName: string }[] };

export type QtyLine = { productId: Id; qty: number; unit?: string | null; pieces?: number | null; pieceWeights?: Qty[] | null };
export type CarrierInput = { workerId: Id; pin: string } | { unsignedReason: string } | { text: string };
export type ShipInput = { idempotencyKey: string; kind: ShipKind; requestId: Id | null; toLocationId: Id;
  lines: (QtyLine & { requestLineId?: Id | null })[]; reasonCode: ReturnReason | null; reasonText: string | null; photoIds: Id[];
  carrier: CarrierInput; overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime };
export type ShipResult = { documentId: Id; number: number; tasksCreated: number };
/** Строка перерасхода. book и shipping = null — идёт подсчёт инвентаризации (D10): учёт скрыт, в ответе ни одного числа. */
export type OverdraftLine = { productId: Id; productName: string; unit: BaseUnit } & ({ book: Qty; shipping: Qty } | { book: null; shipping: null });

// Таск 10 (исполнитель A): выдача под PIN, выпуск, списание, возврат поставщику, отмена в окне (§10, §7).
export const WRITE_OFF_REASONS = ['spoiled', 'broken', 'expired', 'waste', 'other'] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];
export const SUPPLIER_RETURN_REASONS = ['defect', 'spoiled', 'wrong_item', 'other'] as const;
export type SupplierReturnReason = (typeof SUPPLIER_RETURN_REASONS)[number];
/** Документы, которые отменяет cancelRecent: автор — в окне ownCancelWindowHours, кроме выдачи; админ — всегда с причиной. */
export const RECENT_CANCEL_TYPES = ['issue', 'output', 'write_off', 'supplier_return', 'cutting', 'production'] as const;
export type PostedResult = { documentId: Id; number: number };
export type IssueInput = { idempotencyKey: string; workerId: Id; pin: string; lines: QtyLine[]; overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime };
export type OutputInput = { idempotencyKey: string; lines: (QtyLine & { workerId?: Id | null })[]; clientCreatedAt: IsoDateTime };
export type WriteOffInput = { idempotencyKey: string; lines: QtyLine[]; reasonCode: WriteOffReason; reasonText: string | null; photoIds: Id[];
  overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime };
export type SupplierReturnInput = { idempotencyKey: string; supplierId: Id; purchaseDocumentId: Id | null; lines: QtyLine[];
  reasonCode: SupplierReturnReason; reasonText: string | null; photoIds: Id[]; overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime };

import type { Money } from '@/domain/platform/types';

// Инвентаризация (§10, исполнитель 10b). Лист — без цифр учёта; черновик (inventory_counts) — на сервере.
export const INVENTORY_BLANKS = ['block', 'keep_book'] as const;
export type InventoryBlanks = (typeof INVENTORY_BLANKS)[number];
/** `shelf_count` — ревизия Маркета: разница — «продано и потеряно», без расхождения и тревоги. */
export type InventoryKind = 'opening' | 'regular' | 'shelf_count';
export type InventorySheetLine = { productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean; packUnits: { name: string; factor: number }[];
  qty: Qty | null; pieces: number | null };
export type InventorySheet = { inventoryId: Id; number: number; kind: InventoryKind; status: 'counting' | 'finished' | 'cancelled'; startedAt: IsoDateTime;
  /** Записи движения по точке с начала подсчёта — предупреждение перед «Завершить». */
  movementsDuringCount: number; lines: InventorySheetLine[] };
export type InventoryCountInput = { productId: Id; qty: number | null; unit?: string | null; pieces?: number | null };
export type InventoryResult = { inventoryId: Id; number: number; kind: InventoryKind; movementsDuringCount: number; blanksKept: number;
  lines: { productId: Id; productName: string; unit: BaseUnit; expected: Qty; counted: Qty; diff: Qty; diffPieces: number | null; value: Money | null }[];
  shortageValue: Money | null; surplusValue: Money | null;
  /** Ревизия Маркета: «ушло» — Σ недостающего по цене строки, без излишка (продано и потеряно = ушло − больше — в отчёте `market_revisions`); только при seesMoney. */
  goneValue: Money | null };

// Таск 10 (исполнитель A): закупки поставщика на точку — ссылка в возврате поставщику.
export type SupplierPurchaseRef = { documentId: Id; number: number; createdAt: IsoDateTime };
