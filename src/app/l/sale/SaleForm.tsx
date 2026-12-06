'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import type { SaleCustomerOption } from '@/domain/sales/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { type SubmitState, useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { overdraftOf } from '../_ship/model';
import { OverdraftConfirm } from '../_ship/OverdraftConfirm';
import { AddProduct, emptyQty, qtyFields } from '../receive/lines';
import type { SheetProduct } from '../receive/products';
import { createSaleAction } from './actions';

const FORM_ID = 'sale';
type Line = { key: string; product: SheetProduct; qty: QtyInputValue };
type Created = { documentId: Id; number: number };

/** Товары без утверждённой цены из отказа `sales.err.noPrice` (`meta.products`). */
function missingPrices(state: SubmitState<Created>): string[] | null {
  if (state.kind !== 'invalid' || state.error.messageKey !== 'sales.err.noPrice') return null;
  const products = state.error.meta?.products;
  return Array.isArray(products) ? products.map((p) => String((p as { productName?: string }).productName ?? '')) : [];
}

/** Форма отгрузки покупателю: покупатель, товары и количества, «Кто везёт», примечание; перерасход — подтверждение, как у отгрузки в точку. */
export function SaleForm({ customers, products }: { customers: SaleCustomerOption[]; products: SheetProduct[] }) {
  const t = useTranslations('sales.ui.sale');
  const router = useRouter();
  const [customerId, setCustomerId] = useState<Id | null>(customers.length === 1 ? customers[0].id : null);
  const [lines, setLines] = useState<Line[]>([]);
  const [carrierText, setCarrierText] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [clientCreatedAt] = useState(() => new Date().toISOString());

  const send = useCallback((idempotencyKey: string) => createSaleAction({ idempotencyKey, customerId: customerId ?? '', carrierText, note,
    lines: lines.map((l) => { const q = qtyFields(l.product, l.qty); return { productId: l.product.id, ...q, qty: q.qty ?? 0 }; }),
    overdraftConfirmed: confirmed, clientCreatedAt }), [customerId, carrierText, note, lines, confirmed, clientCreatedAt]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: (data) => router.push(`/doc/${data.documentId}`) });
  const over = state.kind === 'invalid' ? (overdraftOf(state.error) ?? []) : [];
  const noPrice = missingPrices(state);
  const changeLines = (next: Line[]) => { setConfirmed(false); setLines(next); };
  const ready = customerId !== null && lines.length > 0 && (over.length === 0 || confirmed) && state.kind !== 'sending';

  return (
    <Screen titleKey="sales.ui.sale.title" backHref="/l" primaryAction={{ labelKey: 'sales.ui.sale.submit', form: FORM_ID, disabled: !ready }}>
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        {customers.length === 0 && <p className="text-body text-ink-muted">{t('noCustomers')}</p>}
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('customer')}</span>
          <select name="customer" value={customerId ?? ''} className={INPUT} aria-invalid={Boolean(fieldError('customerId'))}
            onChange={(e) => setCustomerId(e.target.value || null)}>
            <option value="" />
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <FieldError messageKey={fieldError('customerId')} />
        <ul className="space-y-3">
          {lines.map((l, i) => (
            <li key={l.key} className="space-y-2 rounded-card border border-line bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-h2 font-semibold">{l.product.name}</p>
                <button type="button" className={SECONDARY_BUTTON} onClick={() => changeLines(lines.filter((x) => x.key !== l.key))}>{t('remove')}</button>
              </div>
              <QtyInput name={`qty-${i}`} product={l.product} value={l.qty} errorKey={fieldError(`lines.${i}.qty`)}
                onChange={(qty) => changeLines(lines.map((x) => (x.key === l.key ? { ...x, qty } : x)))} />
            </li>
          ))}
        </ul>
        <FieldError messageKey={fieldError('lines')} />
        <AddProduct products={products} onPick={(product) => changeLines([...lines, { key: crypto.randomUUID(), product, qty: emptyQty() }])} />
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('carrier')}</span>
          <input name="carrierText" value={carrierText} maxLength={500} className={INPUT} onChange={(e) => setCarrierText(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('note')}</span>
          <input name="note" value={note} maxLength={500} className={INPUT} onChange={(e) => setNote(e.target.value)} />
        </label>
        <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
        {noPrice && <p role="alert" className="text-body text-red-text">{t('noPrice', { products: noPrice.join(', ') })}</p>}
        {over.length === 0 && !noPrice && <FormStatus state={state} onRetry={retry} />}
      </form>
    </Screen>
  );
}
