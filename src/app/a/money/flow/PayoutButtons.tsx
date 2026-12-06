'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { decidePayoutAction } from './founderActions';

/** Подпись учредителя под выплатой: «Подтвердить» / «Отклонить» с необязательным комментарием. */
export function PayoutButtons({ docId, number }: { docId: string; number: number }) {
  const t = useTranslations('founders.ui');
  const router = useRouter();
  const [comment, setComment] = useState('');
  const decision = useRef<'approved' | 'rejected'>('approved');
  const send = useSubmit<unknown>(() => decidePayoutAction({ docId, decision: decision.current, comment: comment || null }) as never, { onDone: () => router.refresh() });
  const go = (d: 'approved' | 'rejected') => { decision.current = d; void send.submit(); };
  return (
    <div className="mt-2 flex flex-col gap-2" data-testid={`payout-actions-${number}`}>
      <input className={INPUT} aria-label={t('f.decisionComment')} placeholder={t('f.decisionComment')} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY_BUTTON} onClick={() => go('approved')}>{t('confirm')}</button>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => go('rejected')}>{t('reject')}</button>
      </div>
      <FormStatus state={send.state} onRetry={send.retry} />
    </div>
  );
}
