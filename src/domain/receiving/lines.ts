// Строки слепого листа → строки приёмки в базовой единице (§9): упаковки, «по одной», «Не пришло», заметка.
import { toBaseQty } from '@/domain/catalog/units';
import type { Product } from '@/domain/catalog/types';
import { fail, type LineInput } from '@/domain/ledger';
import type { Id } from '@/domain/platform/types';
import type { ProductInfo } from './queries';
import { roundQty } from './tolerance';
import type { RecountLineInput } from './types';

type InLine = RecountLineInput & { notReceived?: boolean; note?: string | null };

function baseQty(p: ProductInfo, l: InLine, i: number, fields: Record<string, string>): number | null {
  if (l.pieceWeights?.length) return roundQty(l.pieceWeights.reduce((s, v) => s + v, 0));
  if (l.qty === null || l.qty === undefined) { fields[`lines.${i}.qty`] = 'receiving.err.lineEmpty'; return null; }
  const qty = roundQty(toBaseQty({ ...p, group: null, supplyLocationId: null, isActive: true, needsReview: false } as Product, { qty: l.qty, unit: l.unit ?? null }));
  if (p.baseUnit === 'pcs' && !Number.isInteger(qty)) { fields[`lines.${i}.qty`] = 'receiving.err.wholePieces'; return null; }
  return qty;
}

/** Пустая строка (нет числа и не «Не пришло») — VALIDATION с полем строки. */
export function buildLines(products: Map<Id, ProductInfo>, lines: InLine[]): LineInput[] {
  const fields: Record<string, string> = {};
  const out = lines.map((l, i): LineInput | null => {
    const p = products.get(l.productId);
    if (!p) { fields[`lines.${i}.productId`] = 'errors.field.invalid'; return null; }
    const note = l.note?.trim() || null;
    if (l.notReceived) return { productId: p.id, qty: 0, pieces: p.hasPieces ? 0 : null, notReceived: true, note };
    const qty = baseQty(p, l, i, fields);
    if (qty === null) return null;
    const pieces = p.hasPieces ? (l.pieceWeights?.length ?? l.pieces ?? null) : null;
    return { productId: p.id, qty, pieces, pieceWeights: l.pieceWeights?.length ? l.pieceWeights : null,
      enteredQty: l.unit ? l.qty : null, enteredUnit: l.unit ?? null, note };
  });
  if (Object.keys(fields).length > 0) fail('VALIDATION', 'errors.validation', { fields });
  return out as LineInput[];
}
