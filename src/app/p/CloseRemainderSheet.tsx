'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useId, useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import type { TaskRow } from '@/domain/purchasing/types';
import { formatQty } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Sheet } from '@/ui/kit/Sheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { closeTaskRemainderAction } from './actions';

const DANGER_BUTTON = 'flex min-h-control w-full items-center justify-center rounded-control border border-red-text bg-white px-4 text-body font-semibold text-red-text disabled:opacity-50';

/** «Не докупать» (R30): подтверждение с причиной; остаток снимается с задачи, строка заявки закрывается. Безопасная кнопка — главная. */
export function CloseRemainderSheet({ open, onClose, task }: { open: boolean; onClose: () => void; task: TaskRow }) {
  const t = useTranslations('purchasing.ui.tasks');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const inputId = useId();
  const [reason, setReason] = useState('');
  const send = useCallback(() => closeTaskRemainderAction({ taskId: task.id, reason: reason.trim() }), [task.id, reason]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { onClose(); router.refresh(); } });
  const busy = state.kind === 'sending';
  return (
    <Sheet open={open} onClose={onClose} title={t('closeTitle', { product: task.productName })}>
      <p className="text-body text-ink-muted">{t('closeConsequence', { qty: formatQty(task.leftQty, locale) })}</p>
      <label htmlFor={inputId} className="mb-1 mt-4 block text-body font-medium">{t('reason')}</label>
      <input id={inputId} data-autofocus className={INPUT} maxLength={200} value={reason} aria-invalid={Boolean(fieldError('reason'))}
        onChange={(e) => setReason(e.target.value)} />
      <FieldError messageKey={fieldError('reason')} />
      <FormStatus state={state} onRetry={retry} />
      <div className="mt-6 flex flex-col gap-6">
        <button type="button" disabled={busy || reason.trim() === ''} onClick={() => void submit()} className={DANGER_BUTTON}>{t('closeRemainder')}</button>
        <button type="button" className={`${PRIMARY_BUTTON} w-full`} onClick={onClose}>{t('back')}</button>
      </div>
    </Sheet>
  );
}
