'use client';

import { useState } from 'react';
import type { Money } from '@/domain/platform/types';
import { FieldError } from './FieldError';
import { moneyToInput, parseMoney } from './numbers';
import { INPUT } from './tone';

type MoneyInputProps = {
  /** Копейки. Начальное значение; чтобы сбросить поле снаружи, смените key. */
  value: Money | null;
  onChange: (kopecks: Money | null) => void;
  /** Символ валюты из настроек (settings.currencySymbol) — своего по умолчанию нет. */
  currencySymbol: string;
  label?: string;
  errorKey?: string | null;
  name?: string;
};

/** Ввод денег в рублях (запятая или точка), наружу — копейки. */
export function MoneyInput({ value, onChange, currencySymbol, label, errorKey, name }: MoneyInputProps) {
  const [text, setText] = useState(() => (value === null ? '' : moneyToInput(value)));
  return (
    <div className="space-y-1">
      {label && <label className="block text-base font-medium">{label}</label>}
      <div className="flex items-center gap-2">
        <input
          name={name}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={errorKey ? true : undefined}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(parseMoney(e.target.value));
          }}
          className={`${INPUT} text-right text-xl`}
        />
        <span className="min-w-8 text-base text-gray-600">{currencySymbol}</span>
      </div>
      <FieldError messageKey={errorKey} />
    </div>
  );
}
