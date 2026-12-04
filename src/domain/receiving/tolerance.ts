// Допуск сверки (§9, §16): чистая функция — работает и в браузере.
import type { Thresholds } from '@/domain/platform/defaults';
import type { BaseUnit } from '@/domain/platform/types';

export type ToleranceSource = 'supplier' | 'internal';
export type ToleranceProduct = { baseUnit: BaseUnit; isMeat: boolean; hasPieces: boolean };
export type ToleranceThresholds = Pick<Thresholds, 'toleranceMeatSupplierPct' | 'toleranceMeatInternalPct' | 'toleranceWeightedPct'>;

const QTY_SCALE = 1000;
const PERCENT = 100;
export const roundQty = (value: number) => Math.round(value * QTY_SCALE) / QTY_SCALE;

/** Допуск в процентах: штучный 0; мясо — от поставщика и между точками свой; прочий весовой — общий. */
export function tolerancePct(product: ToleranceProduct, source: ToleranceSource, t: ToleranceThresholds): number {
  if (product.baseUnit === 'pcs') return 0;
  if (product.isMeat) return source === 'supplier' ? t.toleranceMeatSupplierPct : t.toleranceMeatInternalPct;
  return t.toleranceWeightedPct;
}

/** В допуске, если |разница| ≤ ожидалось × допуск; штуки «штуки и вес» — без допуска; ожидалось 0 и пришло больше — вне. */
export function isWithinTolerance(a: { product: ToleranceProduct; source: ToleranceSource; thresholds: ToleranceThresholds;
  expected: number; received: number; diffPieces: number | null }): boolean {
  if (a.diffPieces) return false;
  const diff = roundQty(a.received - a.expected);
  if (diff === 0) return true;
  if (a.expected <= 0) return false;
  // Сравнение в тысячных: 1% от 100 кг — ровно 1 кг в допуске, без ошибок двоичной дроби.
  const allowed = Math.round((a.expected * tolerancePct(a.product, a.source, a.thresholds) / PERCENT) * QTY_SCALE);
  return Math.round(Math.abs(diff) * QTY_SCALE) <= allowed;
}
