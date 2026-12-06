'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useId, useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import type { TaskRow } from '@/domain/purchasing/types';
import { formatQty } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { closeTaskRemainderAction } from './actions';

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
    <ConfirmSheet open={open} onClose={onClose} onConfirm={() => void submit()} title={t('closeTitle', { product: task.productName })}
      consequence={t('closeConsequence', { qty: formatQty(task.leftQty, locale) })} confirmLabel={t('closeRemainder')} cancelLabel={t('back')}
      busy={busy} confirmDisabled={reason.trim() === ''}>
      <label htmlFor={inputId} className="mb-1 mt-4 block text-body font-medium">{t('reason')}</label>
      <input id={inputId} className={INPUT} maxLength={200} value={reason} aria-invalid={Boolean(fieldError('reason'))}
        onChange={(e) => setReason(e.target.value)} />
      <FieldError messageKey={fieldError('reason')} />
      <FormStatus state={state} onRetry={retry} />
    </ConfirmSheet>
  );
}
