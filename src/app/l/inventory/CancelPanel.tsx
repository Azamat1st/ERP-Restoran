'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Sheet } from '@/ui/kit/Sheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelInventoryAction } from './actions';

/** Отмена: идущую — автор (причина по желанию), завершённую — админ с причиной (§7). Лист с причиной, права проверяет сервер. */
export function CancelPanel({ inventoryId, reasonRequired, onDone }: { inventoryId: Id; reasonRequired: boolean; onDone: () => void }) {
  const t = useTranslations('movement.inventory.ui.cancel');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const send = useCallback(() => cancelInventoryAction({ inventoryId, reason }), [inventoryId, reason]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone });
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${SECONDARY_BUTTON} w-full`}>{t('open')}</button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('title')}>
        <div className="space-y-3">
          <FormStatus state={state} onRetry={retry} />
          <label className="block space-y-1">
            <span className="text-body">{t(reasonRequired ? 'reasonRequired' : 'reason')}</span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className={INPUT} />
          </label>
          <FieldError messageKey={fieldError('reason')} />
          <button type="button" onClick={submit} disabled={state.kind === 'sending' || (reasonRequired && reason.trim().length === 0)}
            className={`${SECONDARY_BUTTON} w-full border-red-text text-red-text`}>{t('confirm')}</button>
          <button type="button" data-autofocus onClick={() => setOpen(false)} className={PRIMARY_BUTTON}>{t('back')}</button>
        </div>
      </Sheet>
    </>
  );
}
