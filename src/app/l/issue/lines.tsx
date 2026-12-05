'use client';

// Строки операций точки (выдача, выпуск, списание, возврат поставщику): товар, количество, «Убрать», «+ Товар».
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { QtyLine } from '@/domain/movement/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { AddProduct, emptyQty, qtyFields } from '../receive/lines';
import type { SheetProduct } from '../receive/products';

export type OpLine = { key: string; product: SheetProduct; qty: QtyInputValue; workerId?: Id | null };

/** Черновик с устройства — только узнаваемой формы. */
export const isOpLines = (v: unknown): v is OpLine[] => Array.isArray(v)
  && v.every((l) => typeof l?.key === 'string' && typeof l?.product?.id === 'string' && typeof l?.qty?.text === 'string');

export const toQtyLine = (l: OpLine): QtyLine => {
  const q = qtyFields(l.product, l.qty);
  return { productId: l.product.id, ...q, qty: q.qty ?? 0 };
};

type Props = { lines: OpLine[]; products: SheetProduct[]; fieldError: (field: string) => string | null; onChange: (lines: OpLine[]) => void;
  extra?: (line: OpLine, index: number) => ReactNode };

export function LinesField({ lines, products, fieldError, onChange, extra }: Props) {
  const t = useTranslations('movement');
  const patch = (key: string, p: Partial<OpLine>) => onChange(lines.map((x) => (x.key === key ? { ...x, ...p } : x)));
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {lines.map((l, i) => (
          <li key={l.key} className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-lg font-semibold">{l.product.name}</p>
              <button type="button" className={SECONDARY_BUTTON} onClick={() => onChange(lines.filter((x) => x.key !== l.key))}>{t('request.remove')}</button>
            </div>
            <QtyInput name={`qty-${i}`} product={l.product} value={l.qty} errorKey={fieldError(`lines.${i}.qty`)} onChange={(qty) => patch(l.key, { qty })} />
            {extra?.(l, i)}
          </li>
        ))}
      </ul>
      <FieldError messageKey={fieldError('lines')} />
      <AddProduct products={products} onPick={(product) => onChange([...lines, { key: crypto.randomUUID(), product, qty: emptyQty() }])} />
    </div>
  );
}
