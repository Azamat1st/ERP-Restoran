'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Money } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { receiveAdvanceAction, returnAdvanceAction } from './actions';

/** returnHint — куда вернуть остаток: «Верните в главную кассу» или «Верните на счёт …» (туда, откуда выдали, R34). */
type Props = { advanceId: string; status: string; awaitingReceive: boolean; balance: Money; returnPending: boolean; returnHint: string; currencySymbol: string };

/** «Получил», «Вернуть остаток» и «Отчитаться» — что доступно, решает состояние подотчёта; права и порядок проверяет домен. */
export function AdvanceActions({ advanceId, status, awaitingReceive, balance, returnPending, returnHint, currencySymbol }: Props) {
  const t = useTranslations('advances.ui');
  const router = useRouter();
  const [amount, setAmount] = useState<Money | null>(null);
  const onDone = () => router.refresh();
  const receive = useSubmit<{ advanceId: string; status: string }>(() => receiveAdvanceAction({ advanceId }), { onDone });
  const giveBack = useSubmit<unknown>((idempotencyKey) => returnAdvanceAction({ idempotencyKey, advanceId, amount: amount ?? 0 }), { onDone });
  const report = useSubmit<unknown>((idempotencyKey) => returnAdvanceAction({ idempotencyKey, advanceId, amount: 0 }), { onDone });
  if (status === 'issued') {
    return awaitingReceive ? (
      <div className="space-y-2">
        <FormStatus state={receive.state} onRetry={receive.retry} />
        <button type="button" className={PRIMARY_BUTTON} data-testid="advance-receive" disabled={receive.state.kind === 'sending'} onClick={() => void receive.submit()}>{t('receive')}</button>
      </div>
    ) : null;
  }
  // «closed» сюда приходит только с деньгами на руках (закупку из закрытой выдачи отменили): остаток возвращают той же формой.
  if (status !== 'received' && status !== 'closed') return null;
  return (
    <div className="space-y-4">
      {returnPending && <p className="text-body text-ink-muted" data-testid="advance-return-waiting">{t('returnWaiting')}</p>}
      {balance > 0 && !returnPending && (
        <form className="space-y-3 rounded-card bg-white p-4" onSubmit={(e) => { e.preventDefault(); void giveBack.submit(); }}>
          <h2 className="text-h2">{t('returnTitle')}</h2>
          <p className="text-body text-ink-muted" data-testid="advance-return-to">{returnHint}</p>
          <MoneyInput label={t('returnAmount')} name="returnAmount" value={amount} onChange={setAmount} currencySymbol={currencySymbol} />
          <FormStatus state={giveBack.state} onRetry={giveBack.retry} />
          <button type="submit" className={PRIMARY_BUTTON} data-testid="advance-return" disabled={!amount || giveBack.state.kind === 'sending'}>{t('returnDo')}</button>
        </form>
      )}
      {balance <= 0 && !returnPending && (
        <div className="space-y-2">
          <p className="text-small text-ink-muted">{t('reportHint')}</p>
          <FormStatus state={report.state} onRetry={report.retry} />
          <button type="button" className={PRIMARY_BUTTON} data-testid="advance-report" disabled={report.state.kind === 'sending'} onClick={() => void report.submit()}>{t('report')}</button>
        </div>
      )}
    </div>
  );
}
