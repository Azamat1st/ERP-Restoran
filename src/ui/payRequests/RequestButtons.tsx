'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelRequestAction, decideRequestAction, markSentAction } from './actions';

export type RequestActions = { decide: boolean; markSent: boolean; cancel: boolean };

/** Кнопки одной заявки: шаг утверждения, «Отправлено в банк», отмена. Причина обязательна для отказа, возврата и отмены. */
export function RequestButtons({ id, number, can }: { id: string; number: string; can: RequestActions }) {
  const t = useTranslations('payRequests');
  const router = useRouter();
  const [reason, setReason] = useState('');
  // Действие хранится в ref: submit читает его в момент вызова, а не из устаревшего замыкания прошлого рендера.
  const pending = useRef<(() => Promise<unknown>) | null>(null);
  const send = useSubmit<unknown>(async () => (pending.current ? pending.current() : { ok: false, error: { code: 'VALIDATION' } }) as never, { onDone: () => router.refresh() });
  const go = (fn: () => Promise<unknown>) => { pending.current = fn; void send.submit(); };
  const decide = (decision: 'approve' | 'reject' | 'return') => go(() => decideRequestAction({ requestId: id, decision, comment: reason || null }));
  return (
    <div className="mt-2 flex flex-col gap-2" data-testid={`request-actions-${number}`}>
      {(can.decide || can.cancel) && (
        <input className={INPUT} aria-label={t('reason')} placeholder={t('reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      )}
      <div className="flex flex-wrap gap-2">
        {can.decide && <button type="button" className={PRIMARY_BUTTON} onClick={() => decide('approve')}>{t('approve')}</button>}
        {can.decide && <button type="button" className={SECONDARY_BUTTON} onClick={() => decide('return')}>{t('return')}</button>}
        {can.decide && <button type="button" className={SECONDARY_BUTTON} onClick={() => decide('reject')}>{t('reject')}</button>}
        {can.markSent && <button type="button" className={PRIMARY_BUTTON} onClick={() => go(() => markSentAction({ requestId: id }))}>{t('markSent')}</button>}
        {can.cancel && <button type="button" className={SECONDARY_BUTTON} onClick={() => go(() => cancelRequestAction({ requestId: id, reason }))}>{t('cancel')}</button>}
      </div>
      <FormStatus state={send.state} onRetry={send.retry} />
    </div>
  );
}
