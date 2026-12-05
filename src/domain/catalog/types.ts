// Типы модуля catalog («Границы» → catalog). Только типы и константы: безопасно для браузера.
import type { Thresholds } from '@/domain/platform/defaults';
import type { BaseUnit, Id, LocationType, Qty } from '@/domain/platform/types';

export type { Thresholds };
export type PackUnit = { name: string; factor: Qty };
export type Location = { id: Id; name: string; type: LocationType; isActive: boolean; isPlaceholderName: boolean;
  tracksStock: boolean; canBeSource: boolean;
  /** Денежные поля (M-7): режим смен single | day_night, есть ли ККТ, управляющий. */
  shiftMode?: 'single' | 'day_night'; hasCashRegister?: boolean; managerUserId?: Id | null };
export type Product = { id: Id; name: string; group: string | null; baseUnit: BaseUnit; packUnits: PackUnit[];
  isMeat: boolean; hasPieces: boolean; supplyLocationId: Id | null; isActive: boolean; needsReview: boolean };
export type ProductInput = Omit<Product, 'id' | 'isActive' | 'needsReview'>;
export type Supplier = { id: Id; name: string; phone: string | null; note: string | null; isActive: boolean; needsReview: boolean;
  /** Денежные поля (M-7): ИНН, тип, лимит долга в копейках, отсрочка в днях, ИП по умолчанию. */
  inn?: string | null; kind?: 'regular' | 'market' | 'service'; debtLimit?: number | null; paymentDelayDays?: number | null;
  defaultLegalEntityId?: Id | null };
export type Settings = { timezone: string; currency: string; currencySymbol: string; thresholds: Thresholds };
export type MinStockRow = { productId: Id; locationId: Id; minQty: Qty };

/** Тип задаёт поведение точки (§4): остаток ведут склад и цех; источником заявок бывают склад, цех и Маркет. */
export const STOCK_LOCATION_TYPES: readonly LocationType[] = ['warehouse', 'cex'];
export const SOURCE_LOCATION_TYPES: readonly LocationType[] = ['warehouse', 'cex', 'market'];
export const MAX_PACK_UNITS = 3;
export const PRODUCT_NAME_MAX = 120;
