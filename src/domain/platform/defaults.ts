import type { Money } from './types';

/** Пороги проверок (§16). Хранятся в settings.thresholds; меняет админ. */
export type Thresholds = {
  priceGrowthGoodsPct: number;
  priceGrowthGoodsWindowDays: number;
  priceGrowthMeatPct: number;
  priceGrowthMeatWindowDays: number;
  priceSanityFactor: number;
  overTaskPct: number;
  duplicateWindowDays: number;
  duplicateNoNumberDays: number;
  receiveDeadlineHours: number;
  toleranceMeatSupplierPct: number;
  toleranceMeatInternalPct: number;
  toleranceWeightedPct: number;
  receiptTotalTolerancePerLine: Money;
  photoTimeWindowMinutes: number;
  ownCancelWindowHours: number;
  clockSkewFlagMinutes: number;
};

/** Значения по умолчанию §16 (первый запуск и тесты). */
export const DEFAULT_THRESHOLDS: Thresholds = {
  priceGrowthGoodsPct: 3,
  priceGrowthGoodsWindowDays: 30,
  priceGrowthMeatPct: 1,
  priceGrowthMeatWindowDays: 7,
  priceSanityFactor: 10,
  overTaskPct: 10,
  duplicateWindowDays: 365,
  duplicateNoNumberDays: 1,
  receiveDeadlineHours: 24,
  toleranceMeatSupplierPct: 1,
  toleranceMeatInternalPct: 0.5,
  toleranceWeightedPct: 1,
  receiptTotalTolerancePerLine: 100, // 1 ₽ в копейках
  photoTimeWindowMinutes: 10,
  ownCancelWindowHours: 2,
  clockSkewFlagMinutes: 5,
};

/** Валюта по умолчанию — ₽ с досок клиента; подтверждается при первом запуске (§5). */
export const DEFAULT_CURRENCY = { code: 'RUB', symbol: '₽' } as const;
