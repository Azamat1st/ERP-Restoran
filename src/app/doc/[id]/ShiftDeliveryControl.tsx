'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useId, useState } from 'react';
import type { Id, LocalDate } from '@/domain/platform/types';
import { DELAY_REASONS, type DelayReason } from '@/domain/purchasing/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Pill } from '@/ui/kit/Pill';
import { Sheet } from '@/ui/kit/Sheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { reportDeliveryDelayAction } from './deliveryActions';

type Props = { documentId: Id; today: LocalDate; overdue: boolean };

/** Кнопка «Перенести срок» и лист: новая дата (или «пока неизвестна» — только при просрочке), причина из списка, комментарий. */
export function ShiftDeliveryControl({ documentId, today, overdue }: Props) {
  const t = useTranslations('purchasing.ui.dates');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setOpen(true)}>{t('shift')}</button>
      {/* Лист монтируется заново на каждое открытие: новый ключ повтора — новый перенос, повтор внутри открытия — тот же ключ. */}
      {open && <ShiftDeliverySheet documentId={documentId} today={today} overdue={overdue} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShiftDeliverySheet({ documentId, today, overdue, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations('purchasing.ui.dates');
  const tr = useTranslations('purchasing.delay.reason');
  const router = useRouter();
  const ids = { date: useId(), comment: useId() };
  const [unknown, setUnknown] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState<DelayReason | null>(null);
  const [comment, setComment] = useState('');
  const send = useCallback((key: string) => reportDeliveryDelayAction(key, {
    documentId, newPromisedDate: unknown ? null : date, reasonCode: reason ?? 'other', reasonText: comment.trim() || null,
  }), [documentId, unknown, date, reason, comment]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { onClose(); router.refresh(); } });
  const ready = reason !== null && (unknown || date !== '') && (reason !== 'other' || comment.trim() !== '');
  const footer = (
    <div className="space-y-2">
      <FormStatus state={state} onRetry={retry} />
      <button type="button" className={PRIMARY_BUTTON} disabled={!ready || state.kind === 'sending'} onClick={() => void submit()}>{t('shift')}</button>
    </div>
  );
  return (
    <Sheet open onClose={onClose} title={t('shift')} footer={footer}>
      <div className="space-y-4" data-testid="shift-delivery-sheet">
        {overdue && (
          <label className="flex min-h-12 items-center gap-3 text-body font-medium">
            <input type="checkbox" name="dateUnknown" className="h-6 w-6" checked={unknown} onChange={(e) => setUnknown(e.target.checked)} />
            {t('dateUnknown')}
          </label>
        )}
        {!unknown && (
          <div>
            <label htmlFor={ids.date} className="mb-1 block text-body font-medium">{t('newDate')}</label>
            <input id={ids.date} type="date" name="newPromisedDate" data-autofocus min={today} value={date} className={INPUT}
              aria-invalid={Boolean(fieldError('newPromisedDate'))} onChange={(e) => setDate(e.target.value)} />
            <FieldError messageKey={fieldError('newPromisedDate')} />
          </div>
        )}
        {unknown && <p className="text-body text-ink-muted">{t('unknownHint')}</p>}
        <fieldset>
          <legend className="mb-2 text-body font-medium">{t('reason')}</legend>
          <div className="flex flex-wrap gap-2">
            {DELAY_REASONS.map((code) => (
              <Pill key={code} selected={reason === code} className="border border-line-input" onClick={() => setReason(code)}>{tr(code)}</Pill>
            ))}
          </div>
          <FieldError messageKey={fieldError('reasonCode')} />
        </fieldset>
        <div>
          <label htmlFor={ids.comment} className="mb-1 block text-body font-medium">{t(reason === 'other' ? 'commentRequired' : 'comment')}</label>
          <input id={ids.comment} name="reasonText" maxLength={500} value={comment} className={INPUT}
            aria-invalid={Boolean(fieldError('reasonText'))} onChange={(e) => setComment(e.target.value)} />
          <FieldError messageKey={fieldError('reasonText')} />
        </div>
        {!unknown && <p className="text-small text-ink-muted">{t('consequence')}</p>}
      </div>
    </Sheet>
  );
}
