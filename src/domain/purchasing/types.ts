// Типы purchasing («Границы» → purchasing). Только типы и константы: безопасно для браузера.
import type { AlertType, AlertView } from '@/domain/alerts/types';
import type { Location, Product, Supplier } from '@/domain/catalog/types';
import type { AdvanceSnapshot } from '@/domain/payables/advances/types';
import type { Thresholds } from '@/domain/platform/defaults';
import type { DocStatus, Id, IsoDateTime, LocalDate, Money, Qty, TaskStatus } from '@/domain/platform/types';

export const PURCHASE_KINDS = ['self', 'supplier_order'] as const;
export type PurchaseKind = (typeof PURCHASE_KINDS)[number];
export const PURCHASE_PHOTO_ROLES = ['receipt', 'invoice', 'goods'] as const;
export type PurchasePhotoRole = (typeof PURCHASE_PHOTO_ROLES)[number];
export const MAX_PURCHASE_LINES = 50;
/** Сколько частых товаров показывает форма (история 25). */
export const FREQUENT_PRODUCTS = 8;

export type PurchaseLineInput = { productId: Id; taskIds?: Id[]; qty: number; unit?: string | null; pieces?: number | null;
  pricePerUnit: Money | null; priceConfirmed?: boolean; overTaskReason?: string | null };
export const PAYMENT_METHODS = ['advance', 'debt'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type PurchaseInput = { idempotencyKey: string; kind: PurchaseKind; supplierId: Id; toLocationId: Id;
  invoiceNumber: string | null;
  /** self: «Без чека» → акт закупки, нужно фото товара на весах. */
  noReceipt: boolean;
  /** self и !noReceipt — обязательно. */
  receiptTotal: Money | null;
  totalMismatchReason: string | null;
  /** supplier_order — дата обязательна. */
  deliveryDate: LocalDate | null; deliveryNote: string | null;
  /** 1..50; self — цена обязательна. */
  lines: PurchaseLineInput[];
  /** self — минимум одно. */
  photos: { fileId: Id; role: PurchasePhotoRole }[];
  clientCreatedAt: IsoDateTime;
  /** D03: часы телефона в момент отправки; нет — равно clientCreatedAt. */
  clientSentAt?: IsoDateTime | null;
  /** Оплата (таск 14). Нет — по умолчанию: своя закупка — подотчёт, заказ поставщику — долг. Записи очереди первого круга приходят без них. */
  paymentMethod?: PaymentMethod | null;
  /** ИП оплаты; нет — ИП по умолчанию у поставщика. */
  legalEntityId?: Id | null };

/** avg — средняя по окну товара (мясо 7 дней, товар 30), взвешенная по количеству. */
/** `lastSupplierName` — поставщик той же последней закупки (R38); в старом офлайн-справочнике поля нет. */
export type PriceRef = { lastPrice: Money | null; lastDate: LocalDate | null; avgPrice: Money | null; lastSupplierName?: string | null };
export type TaskOrigin = 'request' | 'shortage' | 'min_stock';
export type TaskRow = { id: Id; productId: Id; productName: string; qty: Qty; purchasedQty: Qty;
  /** Недостача приёмки, вернувшаяся в остаток (R29), и закрытое «Не докупать» (R30); leftQty = taskLeftQty(…). */
  shortQty: Qty; waivedQty: Qty; leftQty: Qty; toLocationId: Id;
  toLocationName: string; origin: TaskOrigin; requestNumber: number | null;
  /** «Нужно к» заявки (R25), день в поясе бизнеса; у задач без заявки — null. queryTasks отдаёт всегда; необязательно для строк, собранных вне него. */
  neededBy?: LocalDate | null;
  urgent: boolean; urgentReason: string | null; status: TaskStatus;
  takenBy: { userId: Id; name: string } | null;
  /** Назначенный учредителем закупщик (R24); null — задачу берёт любой. Старый офлайн-кэш поля не имеет. */
  assignedTo?: { userId: Id; name: string } | null; createdAt: IsoDateTime };

/** Задача назначена другому закупщику (R24): на доске — свёрнуто и только для чтения, в счёте «Закупить» её нет. */
export const assignedToOther = (task: Pick<TaskRow, 'assignedTo'>, meId: Id): boolean => !!task.assignedTo && task.assignedTo.userId !== meId;

/** «Осталось купить» задачи — одна формула на сервере и в браузере (R29, R30): заказано − куплено + недостача приёмки − «не докупать». */
export function taskLeftQty(t: { qty: Qty; purchasedQty: Qty; shortQty?: Qty | null; waivedQty?: Qty | null }): Qty {
  const left = Number(t.qty) - Number(t.purchasedQty) + Number(t.shortQty ?? 0) - Number(t.waivedQty ?? 0);
  return Math.max(0, Math.round(left * 1000) / 1000);
}
/** «Покрыто» задачи — куплено минус недостача приёмки (R29): одна формула для «Не докупать», доски и doneQty заявки. */
export function taskCoveredQty(t: { purchasedQty: Qty; shortQty?: Qty | null }): Qty {
  return Math.max(0, Math.round((Number(t.purchasedQty) - Number(t.shortQty ?? 0)) * 1000) / 1000);
}
export type PurchaseWarnings = {
  lines: { index: number;
    priceGrowth?: { lastPrice: Money | null; lastDate: LocalDate | null; avgPrice: Money | null; pct: number };
    /** Нужна priceConfirmed. */
    priceSanity?: { usualPrice: Money };
    /** Нужна overTaskReason. */
    overTask?: { taskQty: Qty; pct: number } }[];
  total?: { linesSum: Money; receiptTotal: Money; diff: Money; matches: boolean };
  /** Только на сервере. */
  duplicate?: { documentId: Id; number: number; date: LocalDate } | null;
  /** Ключи перевода того, что мешает сохранить. */
  blocking: string[] };
export type WarningRefs = { priceRefs: Record<Id, PriceRef>; products: Record<Id, Product>; tasks: Record<Id, TaskRow>; thresholds: Thresholds };
export type PurchaseBootstrap = { generatedAt: IsoDateTime; products: Product[]; suppliers: Supplier[];
  locations: Location[]; openTasks: TaskRow[]; priceRefs: Record<Id, PriceRef>; frequentProductIds: Id[];
  lastBySupplier: Record<Id, PurchaseLineInput[]>; thresholds: Thresholds; currencySymbol: string;
  /** Остаток подотчёта на момент загрузки (для «В подотчёте останется» без сети); null — подотчёта на руках нет. Старый кэш поля не имеет. */
  advance?: AdvanceSnapshot; legalEntities?: { id: Id; name: string }[] };
export type PurchaserHome = { explanationsRequested: AlertView[]; tasks: TaskRow[];
  /** Плитка «Задачи»: то же условие, что значок и источники задач (`purchaserTaskSql`). */
  myTaskCount: number; inTransitCount: number;
  recent: { documentId: Id; number: number; status: DocStatus; supplierName: string; createdAt: IsoDateTime }[] };
export type SubmitPurchaseResult = { documentId: Id; number: number; status: DocStatus; alerts: AlertType[] };

/** Ключи blocking (namespace purchasing). */
export const BLOCK = {
  priceConfirm: 'purchasing.warn.priceConfirmRequired',
  totalReason: 'purchasing.warn.totalReasonRequired',
  overTaskReason: 'purchasing.warn.overTaskReasonRequired',
} as const;

/** Причины переноса обещанной даты (R27) — заготовка до списка заказчика; подписи `purchasing.delay.reason.<code>`, для `other` нужен текст. */
export const DELAY_REASONS = ['supplier_late', 'out_of_stock', 'transport', 'price_changed', 'other'] as const;
export type DelayReason = (typeof DELAY_REASONS)[number];
/** Перенос срока в истории карточки: с какой даты на какую (`null` — «пока неизвестна»), причина, кто и когда. */
export type DeliveryDelayRow = { fromDate: LocalDate; toDate: LocalDate | null; reasonCode: DelayReason; reasonText: string | null; authorName: string; at: string };
/** Блок «Сроки» заказа поставщику (`getDeliveryDates`). */
export type DeliveryDates = { promisedDate: LocalDate; overdue: boolean; delays: DeliveryDelayRow[]; canShift: boolean };
