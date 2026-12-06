'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelPayoutAction, markSignatureAction, payCashAction } from './payoutActions';

/** «Выдать зарплату» у утверждённой ведомости: всем, кому осталось выдать; повтор нажатия — тот же ключ, тот же результат. */
export function PayCashButton({ locationId, month }: { locationId: Id | null; month: string }) {
  const t = useTranslations('payroll.payouts');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { state, submit, retry } = useSubmit((idempotencyKey) => payCashAction({ idempotencyKey, locationId, month }), { onDone: () => { setOpen(false); router.refresh(); } });
  return (
    <div className="space-y-2">
      <FormStatus state={state} onRetry={retry} />
      <button type="button" className={`${PRIMARY_BUTTON} sm:w-auto`} data-testid="pay-cash" onClick={() => setOpen(true)}>{t('pay')}</button>
      <ConfirmSheet open={open} onClose={() => setOpen(false)} onConfirm={() => void submit()} title={t('payTitle')} consequence={t('payConsequence')}
        confirmLabel={t('pay')} busy={state.kind === 'sending'} />
    </div>
  );
}

/** Строка «Истории выплат»: «Подпись получена» (гл. бухгалтер) и «Отменить» с причиной — обратной записью. */
export function PayoutRowActions({ payoutId, isSigned }: { payoutId: Id; isSigned: boolean }) {
  const t = useTranslations('payroll.payouts');
  const router = useRouter();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const sign = useSubmit(() => markSignatureAction({ payoutId }), { onDone: () => router.refresh() });
  const cancel = useSubmit(() => cancelPayoutAction({ payoutId, reason }), { onDone: () => { setCancelOpen(false); setReason(''); router.refresh(); } });
  return (
    <div className="space-y-2">
      <FormStatus state={sign.state} onRetry={sign.retry} />
      <FormStatus state={cancel.state} onRetry={cancel.retry} />
      <div className="flex flex-wrap gap-2">
        {!isSigned && <button type="button" className={SECONDARY_BUTTON} data-testid="payout-sign" disabled={sign.state.kind === 'sending'} onClick={() => void sign.submit()}>{t('sign')}</button>}
        <button type="button" className={SECONDARY_BUTTON} data-testid="payout-cancel" onClick={() => setCancelOpen((v) => !v)}>{t('cancel')}</button>
      </div>
      {cancelOpen && (
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void cancel.submit(); }}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT} aria-label={t('cancelReason')} placeholder={t('cancelReasonHint')} maxLength={500} required />
          <button type="submit" className={SECONDARY_BUTTON} data-testid="payout-cancel-confirm" disabled={reason.trim().length < 3 || cancel.state.kind === 'sending'}>{t('cancelConfirm')}</button>
        </form>
      )}
    </div>
  );
}
