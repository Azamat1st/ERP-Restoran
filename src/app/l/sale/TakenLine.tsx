'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { SaleLine, SaleQtyLine } from '@/domain/sales/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { QtyInput, type QtyInputValue, type QtyProduct } from '@/ui/kit/QtyInput';
import { emptyQty, qtyFields } from '../receive/lines';

// Поле «Принято» строки отгрузки покупателю — в приёмке и в исправлении (ревью 08 №4): китовый `QtyInput` с упаковками товара;
// упаковку в базовую единицу переводит сервер (`baseQty`), экран отдаёт число и имя упаковки как есть.

export const qtyProductOf = (line: SaleLine): QtyProduct => ({ baseUnit: line.unit, packUnits: line.packUnits, hasPieces: line.hasPieces });
export const qtyValueOf = (qty: number): QtyInputValue => ({ ...emptyQty(), text: String(qty) });

/** Строка команды: пустое или неразборчивое поле — null (форма не отправится). */
export function takenInput(line: SaleLine, value: QtyInputValue): Omit<SaleQtyLine, 'qty'> & { qty: number | null } {
  const q = qtyFields(qtyProductOf(line), value);
  return { productId: line.productId, qty: q.qty, unit: q.unit, pieces: q.pieces };
}

export function TakenLine({ line, index, value, onChange, errorKey, labelKey }: { line: SaleLine; index: number; value: QtyInputValue;
  onChange: (value: QtyInputValue) => void; errorKey: string | null | undefined; labelKey: 'accept' | 'correct' }) {
  const t = useTranslations('sales.ui');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  return (
    <li className="space-y-2 rounded-card border border-line bg-white p-3">
      <p className="text-h2 font-semibold">{line.productName}</p>
      <p className="text-body text-ink-muted">{t(`${labelKey}.shipped`, { qty: `${formatQty(line.shipped, locale)} ${tu(line.unit)}` })}</p>
      <QtyInput name={`taken-${index}`} label={t(`${labelKey}.taken`)} product={qtyProductOf(line)} value={value} onChange={onChange} errorKey={errorKey ?? null} />
    </li>
  );
}
