'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ConfirmResult } from '@/domain/cash';
import type { Money } from '@/domain/platform/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { confirmTransferAction, rejectTransferAction } from '../actions';

type Props = { docId: string; currencySymbol: string; /** Акт приёма: подтверждающий пересчитывает слепо. */ needsCount: boolean };

/** «Подтвердить» (у акта приёма — со своим пересчётом) и «Отказать» с причиной. Отправленную сумму подтверждающий не видит. */
export function ConfirmTransfer({ docId, currencySymbol, needsCount }: Props) {
  const t = useTranslations('transfers.ui');
  const router = useRouter();
  const [counted, setCounted] = useState<Money | null>(null);
  const [askReason, setAskReason] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const confirm = useSubmit<ConfirmResult>(() => confirmTransferAction({ docId, countedByReceiver: needsCount ? counted : null }), { onDone: () => router.refresh() });
  const reject = useSubmit<{ docId: string }>(() => rejectTransferAction({ docId, reason }), { onDone: () => { setRejecting(false); router.refresh(); } });
  return (
    <div className="space-y-3" data-testid="confirm-transfer">
      {needsCount && (
        <>
          <p className="text-small text-ink-muted">{t('receiverCountHint')}</p>
          <MoneyInput label={t('receiverCount')} name="receiverCount" value={null} onChange={setCounted} currencySymbol={currencySymbol} />
        </>
      )}
      <FormStatus state={confirm.state} onRetry={confirm.retry} />
      {askReason && <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reason')} aria-label={t('reason')} className={INPUT} maxLength={500} />}
      <FormStatus state={reject.state} onRetry={reject.retry} />
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={PRIMARY_BUTTON} disabled={confirm.state.kind === 'sending' || (needsCount && !counted)} onClick={() => void confirm.submit()}>{t('confirm')}</button>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => (askReason ? setRejecting(reason.trim().length >= 3) : setAskReason(true))}>{t('reject')}</button>
      </div>
      <ConfirmSheet open={rejecting} onClose={() => setRejecting(false)} busy={reject.state.kind === 'sending'} onConfirm={() => void reject.submit()}
        title={t('rejectTitle')} consequence={t('rejectConsequence')} confirmLabel={t('reject')} />
    </div>
  );
}
