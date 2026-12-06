'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id, LocalDate, Money } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { addCustomerDebtAdjustmentAction } from '../../actions';

const FORM_ID = 'customer-debt-adjust';
type Direction = 'up' | 'down';

/** Поправка долга покупателя: «Увеличить» — новая позиция со сроком = дате, «Уменьшить» — гашение по общему правилу «старые первыми». */
export function DebtAdjustForm({ customerId, customerName, today, currencySymbol }: { customerId: Id; customerName: string; today: LocalDate;
  currencySymbol: string }) {
  const t = useTranslations('sales.debt.f');
  const router = useRouter();
  const [direction, setDirection] = useState<Direction>('up');
  const [amount, setAmount] = useState<Money | null>(null);
  const [businessDate, setBusinessDate] = useState<LocalDate>(today);
  const [reason, setReason] = useState('');
  const send = useCallback((idempotencyKey: string) => addCustomerDebtAdjustmentAction({ idempotencyKey, customerId, businessDate, reason: reason.trim(),
    amountDelta: (direction === 'up' ? 1 : -1) * (amount ?? 0) }), [customerId, businessDate, reason, direction, amount]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { router.push(`/a/customers/${customerId}`); router.refresh(); } });
  const ready = amount !== null && amount > 0 && businessDate !== '' && reason.trim().length > 0 && state.kind !== 'sending';

  return (
    <Screen titleKey="sales.debt.formTitle" backHref={`/a/customers/${customerId}`}
      primaryAction={{ labelKey: 'sales.debt.submit', form: FORM_ID, disabled: !ready }}>
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        <p className="text-body text-ink-muted">{customerName}</p>
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('direction')}</span>
          <select name="direction" value={direction} className={INPUT} onChange={(e) => setDirection(e.target.value === 'down' ? 'down' : 'up')}>
            <option value="up">{t('up')}</option>
            <option value="down">{t('down')}</option>
          </select>
        </label>
        <MoneyInput name="amount" label={t('amount')} value={amount} currencySymbol={currencySymbol} errorKey={fieldError('amountDelta')} onChange={setAmount} />
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('date')}</span>
          <input type="date" name="businessDate" value={businessDate} max={today} className={INPUT} aria-invalid={Boolean(fieldError('businessDate'))}
            onChange={(e) => setBusinessDate(e.target.value)} />
        </label>
        <FieldError messageKey={fieldError('businessDate')} />
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('reason')}</span>
          <textarea name="reason" value={reason} maxLength={500} rows={2} placeholder={t('reasonHint')} className={INPUT}
            aria-invalid={Boolean(fieldError('reason'))} onChange={(e) => setReason(e.target.value)} />
        </label>
        <FieldError messageKey={fieldError('reason')} />
        <FormStatus state={state} onRetry={retry} />
      </form>
    </Screen>
  );
}
