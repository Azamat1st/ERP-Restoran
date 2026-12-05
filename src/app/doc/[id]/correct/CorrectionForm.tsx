'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useCallback, useState } from 'react';
import type { BaseUnit, Id, Money } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { parseDecimal } from '@/ui/kit/numbers';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { correctDocumentAction } from '../actions';
import type { CorrectionKind } from '../correction';

export type CorrectionRow = { lineId: Id; productName: string; unit: BaseUnit; qty: number; price: Money | null; pieces: number | null };
type Row = { qty: string; price: Money | null; pieces: string };

/**
 * Форма исправления (§7, история 37): количество (и цена у закупки) по строкам и причина — обязательная после приёмки.
 * У отгрузки 0 убирает строку. revision — версия документа, на которой открыта форма: домен отказывает, если документ с тех пор изменили.
 */
export function CorrectionForm({ documentId, revision, kind, rows, currencySymbol, reasonRequired = true }: { documentId: Id; revision: number;
  kind: CorrectionKind; rows: CorrectionRow[]; currencySymbol: string; reasonRequired?: boolean }) {
  const t = useTranslations('receiving.ui.doc');
  const tc = useTranslations('common');
  const router = useRouter();
  const [values, setValues] = useState<Row[]>(() => rows.map((r) => ({ qty: String(r.qty), price: r.price, pieces: r.pieces === null ? '' : String(r.pieces) })));
  const [reason, setReason] = useState('');
  const set = (i: number, patch: Partial<Row>) => setValues((all) => all.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const send = useCallback((idempotencyKey: string) => correctDocumentAction({ idempotencyKey, documentId, expectedRevision: revision, reason: reason.trim(),
    lines: rows.map((r, i) => ({ lineId: r.lineId, qty: parseDecimal(values[i].qty), pricePerUnit: kind === 'purchase' ? values[i].price : null,
      pieces: r.pieces === null ? null : parseDecimal(values[i].pieces) })) }), [documentId, revision, kind, reason, rows, values]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: (data) => { router.push(`/doc/${data.returnTo}`); router.refresh(); } });
  const onSubmit = (event: FormEvent) => { event.preventDefault(); void submit(); };

  return (
    <form noValidate className="space-y-4" onSubmit={onSubmit}>
      {rows.map((r, i) => (
        <fieldset key={r.lineId} className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
          <legend className="px-1 text-lg font-semibold">{r.productName}</legend>
          <label className="block space-y-1 text-base">
            <span>{t('qty')}, {tc(`unit.${r.unit}`)}</span>
            <input name={`qty-${i}`} inputMode="decimal" className={INPUT} value={values[i].qty} onChange={(e) => set(i, { qty: e.target.value })} />
            <FieldError messageKey={fieldError(`lines.${i}.qty`)} />
          </label>
          {r.pieces !== null && (
            <label className="block space-y-1 text-base">
              <span>{t('pieces')}</span>
              <input name={`pieces-${i}`} inputMode="numeric" className={INPUT} value={values[i].pieces} onChange={(e) => set(i, { pieces: e.target.value })} />
            </label>
          )}
          {kind === 'purchase' && (
            <MoneyInput name={`price-${i}`} label={t('price')} value={r.price} currencySymbol={currencySymbol}
              errorKey={fieldError(`lines.${i}.pricePerUnit`)} onChange={(price) => set(i, { price })} />
          )}
        </fieldset>
      ))}
      <label className="block space-y-1 text-base">
        <span className="font-medium">{t('reason')}</span>
        <textarea name="reason" className={INPUT} rows={3} required={reasonRequired} value={reason} placeholder={reasonRequired ? t('reasonHint') : undefined}
          onChange={(e) => setReason(e.target.value)} />
        <FieldError messageKey={fieldError('reason')} />
      </label>
      <FormStatus state={state} onRetry={retry} />
      <button type="submit" className={`${PRIMARY_BUTTON} w-full`} disabled={state.kind === 'sending'}>{t('save')}</button>
    </form>
  );
}
