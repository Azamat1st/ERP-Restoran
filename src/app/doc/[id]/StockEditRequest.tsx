'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { requestStockEditAction } from './stockMonthActions';

const MIN_REASON = 3;

/** Просьба о правке документа закрытого месяца: сотруднику — «Попросить разрешение», учредителю — «Открыть для правки» (разрешено сразу). */
export function StockEditRequest({ documentId, own }: { documentId: Id; own: boolean }) {
  const t = useTranslations('movement.stockMonth.ui');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const send = useCallback((key: string) => requestStockEditAction(key, { documentId, reason: reason.trim() }), [documentId, reason]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { setOpen(false); router.refresh(); } });
  const label = t(own ? 'openEdit' : 'ask');
  return (
    <div className="space-y-2 print:hidden">
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setOpen(true)}>{label}</button>
      <FormStatus state={state} onRetry={retry} />
      <ConfirmSheet open={open} onClose={() => setOpen(false)} onConfirm={() => void submit()} title={label} consequence={t(own ? 'ownConsequence' : 'askConsequence')}
        confirmLabel={label} cancelLabel={t('back')} busy={state.kind === 'sending'} confirmDisabled={reason.trim().length < MIN_REASON}>
        <label htmlFor="stock-edit-reason" className="mb-1 block text-body font-medium">{t('reason')}</label>
        <textarea id="stock-edit-reason" name="stockEditReason" className={INPUT} rows={3} maxLength={500} value={reason} placeholder={t('reasonPlaceholder')}
          aria-invalid={Boolean(fieldError('reason'))} onChange={(e) => setReason(e.target.value)} />
        <FieldError messageKey={fieldError('reason')} />
      </ConfirmSheet>
    </div>
  );
}
