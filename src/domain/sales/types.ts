// Типы модуля sales (покупатели, цены покупателю). Только типы и константы: безопасно для браузера.
import type { PackUnit } from '@/domain/catalog/types';
import type { BaseUnit, Id, IsoDateTime, LocalDate, Money } from '@/domain/platform/types';

/** Срок оплаты покупателя по умолчанию, дней (заготовка с доски круга 1 — «Открытые места»). */
export const CUSTOMER_PAYMENT_DAYS_DEFAULT = 7;
export const CUSTOMER_PAYMENT_DAYS_MAX = 365;
export const CUSTOMER_NAME_MAX = 120;
/** Строк в одном «Утвердить цены». */
export const CUSTOMER_PRICE_LINES_MAX = 500;

export type Customer = {
  id: Id; name: string; inn: string | null; phone: string | null; note: string | null;
  paymentDays: number; isActive: boolean; createdAt: IsoDateTime;
};

export type CustomerInput = { name: string; inn?: string | null; phone?: string | null; note?: string | null; paymentDays?: number };

/** Цена покупателю: `null` — снять товар с продажи этому покупателю. */
export type CustomerPriceInput = { productId: Id; price: Money | null };

/** Строка экрана цен: действующая сегодня цена и, если утверждена на будущее, следующая. */
export type CustomerPriceLine = {
  productId: Id; productName: string; baseUnit: BaseUnit;
  price: Money | null; validFrom: LocalDate | null;
  upcoming: { price: Money | null; validFrom: LocalDate } | null;
  approvedByName: string | null; approvedAt: IsoDateTime;
};

/** Товар для «+ Товар»: закупочная (цена оценки на сейчас) — подсказка «Подставить закупочные». */
export type CustomerPriceProduct = { id: Id; name: string; baseUnit: BaseUnit; purchasePrice: Money | null };

export type CustomerPrices = {
  customer: Customer;
  today: LocalDate;
  lines: CustomerPriceLine[];
  lastChange: { at: IsoDateTime; byName: string | null } | null;
  /** Право «Утвердить цены» (только учредитель); гл. бухгалтер видит цены без правки. */
  canEdit: boolean;
  /** Только при `canEdit`: активные товары с закупочной. */
  products: CustomerPriceProduct[] | null;
};

/** Откуда отгружают покупателю (решение 15 части A2B): основной склад и Маркет; цех и ресторан — FORBIDDEN по типу точки. */
export const SALE_SOURCE_TYPES = ['warehouse', 'market'] as const;
/** Строк в одной отгрузке покупателю. */
export const SALE_LINES_MAX = 50;
/** Причина исправления и отмены — не короче. */
export const SALE_REASON_MIN = 3;

/** Строка отгрузки: количество в единице ввода (`unit` — упаковка или базовая единица, как в прочих формах склада). */
export type SaleLineInput = { productId: Id; qty: number; unit?: string | null; pieces?: number | null };
/** Строка приёмки и исправления: количество в единице ввода (`unit` — упаковка товара или базовая, переводит сервер), не больше отгруженного. */
export type SaleQtyLine = { productId: Id; qty: number; unit?: string | null; pieces?: number | null };

export type CreateSaleInput = {
  idempotencyKey: string; customerId: Id; lines: SaleLineInput[]; carrierText?: string | null; note?: string | null;
  overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime;
};
export type AcceptSaleInput = {
  idempotencyKey: string; documentId: Id; expectedRevision: number; acceptedOn: LocalDate; lines: SaleQtyLine[];
  photoFileId: Id | null; clientCreatedAt: IsoDateTime;
};
export type CorrectSaleInput = {
  idempotencyKey: string; documentId: Id; expectedRevision: number; lines: SaleQtyLine[]; reason: string; closedEditId?: Id | null;
  /** Принятое растёт сверх остатка источника — подтверждение перерасхода (как у отгрузки). */
  overdraftConfirmed?: boolean;
};
export type CancelSaleInput = { documentId: Id; reason: string; closedEditId?: Id | null };

/** Покупатель для выбора на экране отгрузки (без реквизитов и цен). */
export type SaleCustomerOption = { id: Id; name: string };

/** Строка карточки: отгружено (ревизия 1) и принято (текущая ревизия после приёмки); цена и сумма — только при `seesMoney`. */
export type SaleLine = {
  productId: Id; productName: string; unit: BaseUnit; shipped: number; accepted: number | null; price: Money | null; sum: Money | null;
  /** Для поля «Принято» (`QtyInput`): упаковки товара и «штуки и вес». */
  packUnits: PackUnit[]; hasPieces: boolean;
};

/** Колонки накладной (решение 20): одни у печати A4 и xlsx; цена и сумма — только роли с `seesMoney`. */
export const SALE_INVOICE_COLUMNS = ['no', 'product', 'unit', 'shipped', 'accepted', 'price', 'sum'] as const;
export type SaleInvoiceColumn = (typeof SALE_INVOICE_COLUMNS)[number];
const MONEY_COLUMNS: readonly SaleInvoiceColumn[] = ['price', 'sum'];
export const saleInvoiceColumns = (withMoney: boolean): SaleInvoiceColumn[] =>
  SALE_INVOICE_COLUMNS.filter((c) => withMoney || !MONEY_COLUMNS.includes(c));

export type SaleView = {
  id: Id; number: number; status: 'in_transit' | 'received' | 'received_with_discrepancy' | 'cancelled'; revision: number;
  location: { id: Id; name: string }; customer: { id: Id; name: string; inn: string | null };
  createdAt: IsoDateTime; shippedOn: LocalDate; acceptedOn: LocalDate | null; today: LocalDate;
  carrierText: string | null; note: string | null;
  lines: SaleLine[];
  /** Сумма принятого (после приёмки) или отгруженного (до неё); null — роль без денег товара. */
  total: Money | null;
  /** Долг по этой отгрузке и срок оплаты — только `sales.debts.view` (учредитель, гл. бухгалтер). */
  debt: { amount: Money; dueDate: LocalDate | null } | null;
  actions: { accept: boolean; correct: boolean; cancel: boolean };
};

/** Позиция долга покупателя (решение 16): отгрузка или поправка «+»; оплачено — гашением «старые первыми» при чтении. */
export type CustomerDebtPosition = {
  /** id отгрузки или записи поправки. */
  id: string; kind: 'sale' | 'adjustment'; documentId: Id | null; number: number | null; acceptedOn: LocalDate | null; dueDate: LocalDate | null;
  amount: Money; paid: Money; remaining: Money;
  /** Дата гашения, закрывшего позицию (день, когда пришли деньги); не закрыта — null. */
  paidOn: LocalDate | null;
  /** (paidOn или сегодня) − срок, не меньше 0. */
  overdueDays: number; reason: string | null;
};
export type CustomerDebtEntryKind = 'shipment' | 'correction' | 'payment' | 'adjustment';
/** Запись книги долга для истории карточки: оплата — «пришло businessDate · внесено createdAt». */
export type CustomerDebtEntryView = {
  id: Id; kind: CustomerDebtEntryKind; amount: Money; businessDate: LocalDate; createdAt: IsoDateTime; documentId: Id | null; number: number | null;
  reason: string | null; byName: string | null;
};
export type CustomerDebt = {
  customerId: Id; today: LocalDate;
  /** Долг = Σ записей; < 0 — аванс покупателя. */
  balance: Money; overdue: Money; advance: Money;
  positions: CustomerDebtPosition[]; history: CustomerDebtEntryView[];
  /** «Поправка долга» — только учредитель. */
  canAdjust: boolean;
};
export type CustomerDebtTotal = { customerId: Id; balance: Money; overdue: Money };
export type CustomerDebtAdjustmentInput = { idempotencyKey: string; customerId: Id; amountDelta: Money; businessDate: LocalDate; reason: string };
