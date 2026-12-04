'use client';

import { useTranslations } from 'next-intl';
import type { BaseUnit } from '@/domain/platform/types';
import { FieldError } from './FieldError';
import { parseDecimal } from './numbers';
import { INPUT, SECONDARY_BUTTON } from './tone';

export type QtyProduct = { baseUnit: BaseUnit; packUnits: { name: string; factor: number }[]; hasPieces: boolean };

/** Сырое значение поля: экран переводит его в базовую единицу через catalog.toBaseQty / parseQty. */
export type QtyInputValue = {
  text: string;
  /** null — базовая единица товара; иначе имя упаковки. */
  unit: string | null;
  /** У товара «штуки и вес» — число штук. */
  piecesText?: string;
  /** Режим «по одной»: вес каждой штуки; null — режим выключен. */
  byOne?: string[] | null;
};

const QTY_DECIMALS = 3;

type QtyInputProps = {
  product: QtyProduct;
  value: QtyInputValue;
  onChange: (value: QtyInputValue) => void;
  label?: string;
  errorKey?: string | null;
  name?: string;
};

/** Ввод количества: запятая и точка, единица справа, чип упаковки; у «штуки и вес» — штуки, кг и режим «по одной». */
export function QtyInput({ product, value, onChange, label, errorKey, name }: QtyInputProps) {
  const t = useTranslations('common');
  const unitLabel = (unit: string | null) => {
    if (unit === null) return t(`unit.${product.baseUnit}`);
    const pack = product.packUnits.find((p) => p.name === unit);
    return pack ? `${pack.name} ${pack.factor} ${t(`unit.${product.baseUnit}`)}` : unit;
  };
  const byOne = value.byOne ?? null;
  const setByOne = (weights: string[] | null) => {
    if (!weights) return onChange({ ...value, byOne: null });
    const sum = weights.reduce((total, w) => total + (parseDecimal(w) ?? 0), 0);
    onChange({ ...value, unit: null, byOne: weights, piecesText: String(weights.length), text: sum ? String(Number(sum.toFixed(QTY_DECIMALS))) : '' });
  };

  return (
    <div className="space-y-2">
      {label && <label className="block text-base font-medium">{label}</label>}
      <div className="flex items-center gap-2">
        <input
          name={name}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={errorKey ? true : undefined}
          readOnly={byOne !== null}
          value={value.text}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          className={`${INPUT} text-right text-xl`}
        />
        <span className="min-w-12 text-base text-gray-600">{unitLabel(value.unit)}</span>
      </div>
      {product.packUnits.length > 0 && byOne === null && (
        <div className="flex flex-wrap gap-2">
          {[null, ...product.packUnits.map((p) => p.name)].map((unit) => (
            <button
              key={unit ?? '__base'}
              type="button"
              aria-pressed={value.unit === unit}
              onClick={() => onChange({ ...value, unit })}
              className={`min-h-12 rounded-full border px-4 text-base ${value.unit === unit ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300'}`}
            >
              {unitLabel(unit)}
            </button>
          ))}
        </div>
      )}
      {product.hasPieces && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              inputMode="numeric"
              autoComplete="off"
              readOnly={byOne !== null}
              value={value.piecesText ?? ''}
              onChange={(e) => onChange({ ...value, piecesText: e.target.value })}
              className={`${INPUT} text-right text-xl`}
            />
            <span className="min-w-12 text-base text-gray-600">{t('qty.pieces')}</span>
          </div>
          <button type="button" aria-pressed={byOne !== null} onClick={() => setByOne(byOne ? null : [''])} className={SECONDARY_BUTTON}>
            {t('qty.byOne')}
          </button>
          {byOne?.map((weight, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="min-w-20 text-base">{t('qty.pieceN', { n: index + 1 })}</span>
              <input
                inputMode="decimal"
                autoComplete="off"
                value={weight}
                onChange={(e) => setByOne(byOne.map((w, i) => (i === index ? e.target.value : w)))}
                className={`${INPUT} text-right`}
              />
              <span className="text-base text-gray-600">{t(`unit.${product.baseUnit}`)}</span>
            </div>
          ))}
          {byOne && (
            <button type="button" onClick={() => setByOne([...byOne, ''])} className={SECONDARY_BUTTON}>
              {t('qty.addPiece')}
            </button>
          )}
        </div>
      )}
      <FieldError messageKey={errorKey} />
    </div>
  );
}
