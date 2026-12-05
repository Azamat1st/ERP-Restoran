// Поле количества листа инвентаризации ↔ число черновика на сервере. Безопасно и для сервера, и для браузера.
import type { InventoryCountInput, InventorySheetLine } from '@/domain/movement/types';
import type { QtyInputValue } from '@/ui/kit/QtyInput';
import { parseDecimal } from '@/ui/kit/numbers';

/** Задержка автосохранения после последней правки поля; уход из поля сохраняет сразу. */
export const SAVE_DELAY_MS = 700;

export type SaveState = 'saved' | 'pending' | 'saving' | 'failed' | 'invalid';

/** Строка листа на экране: сырое поле и состояние его сохранения на сервере. */
export type CountLine = { line: InventorySheetLine; value: QtyInputValue; save: SaveState };

export function valueOf(line: InventorySheetLine): QtyInputValue {
  return { text: line.qty === null ? '' : String(line.qty), unit: null, piecesText: line.pieces === null ? '' : String(line.pieces), byOne: null };
}

export const toCountLines = (lines: InventorySheetLine[]): CountLine[] => lines.map((line) => ({ line, value: valueOf(line), save: 'saved' }));

/** Пустое поле — строка не посчитана (qty: null); нечитаемое число — null, на сервер не уходит. «По одной» уже сложено в text. */
export function toCountInput(line: InventorySheetLine, value: QtyInputValue): InventoryCountInput | null {
  const text = value.text.trim();
  const qty = text === '' ? null : parseDecimal(text);
  if (text !== '' && qty === null) return null;
  const piecesText = value.piecesText?.trim() ?? '';
  const pieces = line.hasPieces && piecesText !== '' ? parseDecimal(piecesText) : null;
  if (piecesText !== '' && line.hasPieces && (pieces === null || !Number.isInteger(pieces))) return null;
  return { productId: line.productId, qty, unit: qty === null ? null : value.unit, pieces: qty === null ? null : pieces };
}

/** Пустые строки — по последним данным сервера (второе устройство могло досчитать). */
export const blankCount = (lines: InventorySheetLine[]): number => lines.filter((l) => l.qty === null).length;
