// Типы модуля movement (§10, «Границы» → movement). Браузерный код импортирует только этот файл.
import type { AlertView } from '@/domain/alerts/types';
import type { Location } from '@/domain/catalog/types';
import type { BaseUnit, Id, IsoDateTime, Qty, RequestStatus } from '@/domain/platform/types';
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
export type CreateRequestInput = { idempotencyKey: string; lines: RequestLineInput[]; urgent: boolean; urgentReason: string | null; note: string | null };
export type CreateRequestResult = { requestId: Id; number: number; routes: { source: RequestSource; lineCount: number }[] };

export type RequestView = { id: Id; number: number; status: RequestStatus; locationId: Id; locationName: string; authorName: string;
  urgent: boolean; urgentReason: string | null; note: string | null; closedReason: string | null; createdAt: IsoDateTime;
  canCancel: boolean; canClose: boolean;
  lines: { id: Id; productId: Id; productName: string; unit: BaseUnit; qty: Qty;
    /** null — принимающей стороне, пока по строке есть слепая для неё отгрузка (§4, D06): экран показывает только состояние строки. */
    shippedQty: Qty | null; source: RequestSource; state: RequestLineState }[] };

export type PickList = { requestId: Id; number: number; toLocation: { id: Id; name: string }; urgent: boolean; urgentReason: string | null;
  lines: { requestLineId: Id; productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean; packUnits: { name: string; factor: number }[];
    requested: Qty; shipped: Qty; remaining: Qty; bookBalance: Qty | null }[];
  workers: { id: Id; fullName: string }[] };

export type ToPickItem = { requestId: Id; number: number; fromName: string; urgent: boolean; lineCount: number; createdAt: IsoDateTime };
export type MyRequestItem = { requestId: Id; number: number; status: RequestStatus; urgent: boolean; lineCount: number; createdAt: IsoDateTime; updatedAt: IsoDateTime };
export type LocationHome = { location: Location; awaiting: AwaitingItem[]; toPick: ToPickItem[]; myRequests: MyRequestItem[];
  explanationsRequested: AlertView[]; openInventoryId: Id | null; workers: { id: Id; fullName: string }[] };

export type QtyLine = { productId: Id; qty: number; unit?: string | null; pieces?: number | null; pieceWeights?: Qty[] | null };
export type CarrierInput = { workerId: Id; pin: string } | { unsignedReason: string } | { text: string };
export type ShipInput = { idempotencyKey: string; kind: ShipKind; requestId: Id | null; toLocationId: Id;
  lines: (QtyLine & { requestLineId?: Id | null })[]; reasonCode: ReturnReason | null; reasonText: string | null; photoIds: Id[];
  carrier: CarrierInput; overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime };
export type ShipResult = { documentId: Id; number: number; tasksCreated: number };
export type OverdraftLine = { productId: Id; productName: string; unit: BaseUnit; book: Qty; shipping: Qty };
