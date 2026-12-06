// Типы модуля sales (покупатели, цены покупателю). Только типы и константы: безопасно для браузера.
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
