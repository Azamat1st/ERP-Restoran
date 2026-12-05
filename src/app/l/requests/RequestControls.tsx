'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelRequestAction, closeRequestRemainderAction } from '../actions';

type Mode = 'cancel' | 'close';

/** «Отменить заявку» (пока ничего не отгружено и не куплено) и «Закрыть остаток» с причиной (автор или источник). */
export function RequestControls({ requestId, canCancel, canClose }: { requestId: Id; canCancel: boolean; canClose: boolean }) {
  const t = useTranslations('movement.request');
  const tc = useTranslations('common');
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [reason, setReason] = useState('');
  const send = useCallback(() => (mode === 'cancel' ? cancelRequestAction({ requestId, reason: reason.trim() || null })
    : closeRequestRemainderAction({ requestId, reason: reason.trim() })), [mode, requestId, reason]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { setMode(null); router.refresh(); } });
  if (!canCancel && !canClose) return null;
  if (!mode) {
    return (
      <div className="grid gap-3">
        {canCancel && <button type="button" className={SECONDARY_BUTTON} onClick={() => setMode('cancel')}>{t('cancel')}</button>}
        {canClose && <button type="button" className={SECONDARY_BUTTON} onClick={() => setMode('close')}>{t('close')}</button>}
      </div>
    );
  }
  return (
    <form noValidate className="space-y-3 rounded-xl border border-gray-200 bg-white p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="block space-y-1">
        <span className="text-base font-medium">{mode === 'cancel' ? t('cancelReason') : t('closeReason')}</span>
        <input name="reason" value={reason} maxLength={500} className={INPUT} aria-invalid={Boolean(fieldError('reason'))} onChange={(e) => setReason(e.target.value)} />
      </label>
      <FieldError messageKey={fieldError('reason')} />
      <FormStatus state={state} onRetry={retry} />
      <button type="submit" disabled={state.kind === 'sending'} className={PRIMARY_BUTTON}>{t('confirm')}</button>
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setMode(null)}>{tc('action.cancel')}</button>
    </form>
  );
}
