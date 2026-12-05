'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CreatedTransfer } from '@/domain/cash';
import type { Money } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { handoverAction } from '../actions';

/** Акт приёма: менеджер кассы сдаёт деньги в главную кассу; пока гл. бухгалтер не пересчитал, деньги «в пути». */
export function HandoverForm({ currencySymbol, onHandLabel }: { currencySymbol: string; onHandLabel: string }) {
  const t = useTranslations('transfers.ui');
  const router = useRouter();
  const [amount, setAmount] = useState<Money | null>(null);
  const send = useSubmit<CreatedTransfer>((idempotencyKey) => handoverAction({ idempotencyKey, amount: amount ?? 0 }), { onDone: () => router.refresh() });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="handover-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('handoverTitle')}</h2>
      <p className="text-small text-ink-muted">{onHandLabel}</p>
      <MoneyInput label={t('amount')} name="amount" value={null} onChange={setAmount} currencySymbol={currencySymbol} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {send.state.kind === 'done' ? <p className="text-body font-semibold" data-testid="handover-sent">{t('sent')}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!amount || send.state.kind === 'sending'}>{t('send')}</button>}
    </form>
  );
}
