'use client';

import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useCallback, useState } from 'react';
import type { Id, Locale, Money } from '@/domain/platform/types';
import type { InvoiceSheet } from '@/domain/receiving/types';
import { formatMoney, formatQty } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { parseDecimal } from '@/ui/kit/numbers';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { PhotoField } from '@/ui/receiving/PhotoField';
import { submitInvoiceAction } from './actions';
import { ResultView } from './ResultView';

const FORM_ID = 'invoice';
type Row = { qty: string; price: Money | null };

/** Шаг 2 — накладная (§9): номер и фото обязательны; по строкам количество и цена с бумаги, подсказка — заказанное и согласованная цена. */
export function InvoiceForm({ sheet, currencySymbol }: { sheet: InvoiceSheet; currencySymbol: string }) {
  const t = useTranslations('receiving.ui.invoice');
  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [photoId, setPhotoId] = useState<Id | null>(null);
  const [rows, setRows] = useState<Row[]>(() => sheet.lines.map(() => ({ qty: '', price: null })));
  const [total, setTotal] = useState<Money | null>(null);
  const [emptyRows, setEmptyRows] = useState<number[]>([]);
  const setRow = (index: number, patch: Partial<Row>) => setRows((all) => all.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const send = useCallback(() => submitInvoiceAction({ receiptId: sheet.receiptId, invoiceNumber, photoIds: photoId ? [photoId] : [],
    lines: sheet.lines.map((l, i) => ({ productId: l.productId, incomingLineId: l.incomingLineId, invoiceQty: parseDecimal(rows[i].qty) ?? 0,
      invoicePrice: rows[i].price })), invoiceTotal: total }), [sheet, invoiceNumber, photoId, rows, total]);
  const { state, submit, retry, fieldError } = useSubmit(send);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const empty = rows.flatMap((r, i) => (parseDecimal(r.qty) === null ? [i] : []));
    setEmptyRows(empty);
    if (empty.length === 0) void submit();
  };
  if (state.kind === 'done') return <ResultView comparison={state.data.comparison} currencySymbol={currencySymbol} />;
  const qty = (value: number, unit: string) => `${formatQty(value, locale)} ${tc(`unit.${unit}`)}`;

  return (
    <Screen titleKey="receiving.ui.invoice.title" backHref="/l"
      primaryAction={{ labelKey: 'receiving.ui.invoice.submit', form: FORM_ID, disabled: state.kind === 'sending' }}>
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={onSubmit}>
        <label className="block space-y-1">
          <span className="text-base font-medium">{t('number')}</span>
          <input name="invoiceNumber" value={invoiceNumber} maxLength={100} onChange={(e) => setInvoiceNumber(e.target.value)} className={INPUT}
            aria-invalid={fieldError('invoiceNumber') ? true : undefined} />
        </label>
        <FieldError messageKey={fieldError('invoiceNumber')} />
        <PhotoField purpose="invoice" label={t('photo')} onUploaded={setPhotoId} onRemoved={() => setPhotoId(null)} />
        <FieldError messageKey={fieldError('photoIds')} />
        <ul className="space-y-3">
          {sheet.lines.map((line, i) => (
            <li key={`${line.productId}:${line.incomingLineId ?? 'extra'}`} className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
              <p className="text-lg font-semibold">{line.productName}</p>
              <p className="text-base text-gray-600">
                {t('received', { qty: qty(line.receivedQty, line.unit) })}
                {line.orderedQty !== null && <> · {t('ordered', { qty: qty(line.orderedQty, line.unit) })}</>}
                {line.agreedPrice !== null && <> · {t('agreed', { price: formatMoney(line.agreedPrice, { locale, symbol: currencySymbol }) })}</>}
              </p>
              <label className="block space-y-1">
                <span className="text-base">{t('qty')}</span>
                <span className="flex items-center gap-2">
                  <input name={`invoice-qty-${i}`} inputMode="decimal" autoComplete="off" value={rows[i].qty} className={`${INPUT} text-right text-xl`}
                    aria-invalid={emptyRows.includes(i) || fieldError(`lines.${i}.invoiceQty`) ? true : undefined}
                    onChange={(e) => setRow(i, { qty: e.target.value })} />
                  <span className="min-w-12 text-base text-gray-600">{tc(`unit.${line.unit}`)}</span>
                </span>
              </label>
              <FieldError messageKey={emptyRows.includes(i) ? 'receiving.err.lineEmpty' : fieldError(`lines.${i}.invoiceQty`)} />
              <MoneyInput name={`invoice-price-${i}`} label={t('price')} value={rows[i].price} currencySymbol={currencySymbol}
                onChange={(price) => setRow(i, { price })} errorKey={fieldError(`lines.${i}.invoicePrice`)} />
            </li>
          ))}
        </ul>
        <MoneyInput name="invoiceTotal" label={t('total')} value={total} currencySymbol={currencySymbol} onChange={setTotal}
          errorKey={fieldError('invoiceTotal')} />
        <FormStatus state={state} onRetry={retry} />
      </form>
    </Screen>
  );
}
