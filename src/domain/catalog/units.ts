// Чистые функции единиц (§3): работают и в браузере — импортируйте этот файл напрямую, не index.
import type { BaseUnit, Qty } from '@/domain/platform/types';
import type { Product } from './types';

export const QTY_MAX = 1_000_000;
const QTY_DECIMALS = 3;
const SCALE = 10 ** QTY_DECIMALS;
const QTY_TEXT = /^\d+([.,]\d+)?$/;

type Parsed = { ok: true; value: number } | { ok: false; messageKey: string };

const round3 = (value: number) => Math.round(value * SCALE) / SCALE;

/** Ключ ошибки для уже числового количества или null: > 0, ≤ 1 000 000, у шт — целое, у кг и л — до 3 знаков. */
export function qtyError(value: number, unit: BaseUnit, decimals?: number): string | null {
  if (!Number.isFinite(value)) return 'errors.field.number';
  if (value < 0) return 'errors.field.negative';
  if (value === 0) return 'errors.field.zero';
  if (value > QTY_MAX) return 'errors.field.tooLarge';
  if (unit === 'pcs' && !Number.isInteger(value)) return 'errors.field.integer';
  const tooPrecise = decimals !== undefined ? decimals > QTY_DECIMALS : Math.abs(value * SCALE - Math.round(value * SCALE)) > 1e-6;
  return tooPrecise ? 'catalog.qty.decimals' : null;
}

/** «41,5» и «41.5», пробелы по краям; отказ для пустого, не числа, отрицательных, нуля и больше 1 000 000. */
export function parseQty(text: string, unit: BaseUnit): Parsed {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { ok: false, messageKey: 'errors.field.required' };
  const negative = trimmed.startsWith('-');
  const body = negative ? trimmed.slice(1).trim() : trimmed;
  if (!QTY_TEXT.test(body)) return { ok: false, messageKey: 'errors.field.number' };
  if (negative) return { ok: false, messageKey: 'errors.field.negative' };
  const value = Number(body.replace(',', '.'));
  const decimals = body.split(/[.,]/)[1]?.length ?? 0;
  const messageKey = qtyError(value, unit, decimals);
  return messageKey ? { ok: false, messageKey } : { ok: true, value };
}

/** Количество в базовой единице: unit — null, базовая единица или имя упаковки («2 мешка» риса = 50 кг). */
export function toBaseQty(product: Product, input: { qty: number; unit: string | null }): Qty {
  if (input.unit === null || input.unit === product.baseUnit) return round3(input.qty);
  const pack = product.packUnits.find((p) => p.name === input.unit);
  if (!pack) throw new Error(`toBaseQty: у товара ${product.id} нет единицы «${input.unit}»`);
  return round3(input.qty * pack.factor);
}
