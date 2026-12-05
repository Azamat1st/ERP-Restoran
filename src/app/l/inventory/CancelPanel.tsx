'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelInventoryAction } from './actions';

/** Отмена: идущую — автор (причина по желанию), завершённую — админ с причиной (§7). Права проверяет сервер. */
export function CancelPanel({ inventoryId, reasonRequired, onDone }: { inventoryId: Id; reasonRequired: boolean; onDone: () => void }) {
  const t = useTranslations('movement.inventory.ui.cancel');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const send = useCallback(() => cancelInventoryAction({ inventoryId, reason }), [inventoryId, reason]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone });
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className={`${SECONDARY_BUTTON} w-full`}>{t('open')}</button>;
  }
  return (
    <section aria-labelledby="inventory-cancel" className="space-y-3 rounded-xl border border-gray-200 bg-white p-3">
      <h2 id="inventory-cancel" className="text-lg font-semibold">{t('title')}</h2>
      <FormStatus state={state} onRetry={retry} />
      <label className="block space-y-1">
        <span className="text-base">{t(reasonRequired ? 'reasonRequired' : 'reason')}</span>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className={INPUT} />
      </label>
      <FieldError messageKey={fieldError('reason')} />
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className={`${SECONDARY_BUTTON} flex-1`}>{t('back')}</button>
        <button type="button" onClick={submit} disabled={state.kind === 'sending' || (reasonRequired && reason.trim().length === 0)}
          className={`${SECONDARY_BUTTON} flex-1 border-red-300 text-red-700`}>{t('confirm')}</button>
      </div>
    </section>
  );
}
