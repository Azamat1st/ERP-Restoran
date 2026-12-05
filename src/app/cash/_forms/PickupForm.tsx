'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { BlindResult } from '@/domain/cash';
import type { Locale, Money } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { pickupAction } from '../actions';

type Props = { locationId: string; locationName: string; currencySymbol: string };

/** Слепое снятие кассы: поле «Насчитано» без книги. Книга и разница приходят в ответе сервера только после записи. */
export function PickupForm({ locationId, locationName, currencySymbol }: Props) {
  const t = useTranslations('transfers.ui');
  const router = useRouter();
  const [counted, setCounted] = useState<Money | null>(null);
  const [change, setChange] = useState<Money | null>(null);
  const send = useSubmit<BlindResult>((idempotencyKey) => pickupAction({ idempotencyKey, locationId, counted: counted ?? 0, leftForChange: change }), { onDone: () => router.refresh() });
  const done = send.state.kind === 'done' ? send.state.data : null;
  const locale = useLocale() as Locale;
  const fmt = (v: Money) => formatMoney(v, { locale, symbol: currencySymbol });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="pickup-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('pickupTitle')}: {locationName}</h2>
      <p className="text-small text-ink-muted">{t('pickupHint')}</p>
      <MoneyInput label={t('counted')} name="counted" value={null} onChange={setCounted} currencySymbol={currencySymbol} />
      <MoneyInput label={t('leftForChange')} name="change" value={null} onChange={setChange} currencySymbol={currencySymbol} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {done ? (
        <div className="space-y-1 text-body" data-testid="pickup-result">
          <p className="font-semibold">{t('recorded')}</p>
          <p>{t('counted')}: {fmt(done.counted)}</p>
          <p>{t('book')}: {fmt(done.expected)}</p>
          <p data-testid="pickup-diff">{t('diff')}: {fmt(done.diff)}</p>
        </div>
      ) : (
        <button type="submit" className={PRIMARY_BUTTON} disabled={!counted || send.state.kind === 'sending'}>{t('record')}</button>
      )}
    </form>
  );
}
