'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { SaleView } from '@/domain/sales/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import type { QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { overdraftOf } from '@/app/l/_ship/model';
import { OverdraftConfirm } from '@/app/l/_ship/OverdraftConfirm';
import { correctSaleAction } from '@/app/l/sale/actions';
import { TakenLine, takenInput, qtyValueOf } from '@/app/l/sale/TakenLine';

const FORM_ID = 'sale-correct';

/**
 * Исправление отгрузки покупателю после приёмки (ревью 08 №4): принято по строкам (`QtyInput`, не больше отгруженного) и причина.
 * Больше принятого — меньше остатка источника: при перерасходе домен отвечает предупреждением, без галочки исправление не уходит.
 */
export function SaleCorrectForm({ sale }: { sale: SaleView }) {
  const t = useTranslations('sales.ui.correct');
  const router = useRouter();
  const [taken, setTaken] = useState<QtyInputValue[]>(() => sale.lines.map((l) => qtyValueOf(l.accepted ?? 0)));
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const lines = sale.lines.map((l, i) => takenInput(l, taken[i]));

  const send = useCallback((idempotencyKey: string) => correctSaleAction({ idempotencyKey, documentId: sale.id, expectedRevision: sale.revision,
    reason: reason.trim(), lines: lines.map((l) => ({ ...l, qty: l.qty ?? 0 })), overdraftConfirmed: confirmed }), [sale, reason, lines, confirmed]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { router.push(`/doc/${sale.id}`); router.refresh(); } });
  const over = state.kind === 'invalid' ? (overdraftOf(state.error) ?? []) : [];
  const change = (i: number, value: QtyInputValue) => { setConfirmed(false); setTaken(taken.map((v, j) => (j === i ? value : v))); };
  const ready = reason.trim().length > 0 && lines.every((l) => l.qty !== null && l.qty >= 0) && (over.length === 0 || confirmed) && state.kind !== 'sending';

  return (
    <Screen titleKey="sales.ui.correct.title" backHref={`/doc/${sale.id}`}
      primaryAction={{ labelKey: 'sales.ui.correct.submit', form: FORM_ID, disabled: !ready }}>
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        <p className="text-body text-ink-muted">{sale.customer.name}</p>
        <ul className="space-y-3">
          {sale.lines.map((l, i) => (
            <TakenLine key={l.productId} line={l} index={i} value={taken[i]} labelKey="correct" errorKey={fieldError(`lines.${i}.qty`)}
              onChange={(value) => change(i, value)} />
          ))}
        </ul>
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('reason')}</span>
          <textarea name="reason" value={reason} maxLength={500} rows={2} className={INPUT} aria-invalid={Boolean(fieldError('reason'))}
            onChange={(e) => setReason(e.target.value)} />
        </label>
        <FieldError messageKey={fieldError('reason')} />
        <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
        {over.length === 0 && <FormStatus state={state} onRetry={retry} />}
      </form>
    </Screen>
  );
}
