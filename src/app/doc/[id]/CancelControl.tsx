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
import { cancelInventoryAction, cancelRecordAction, cancelTransferAction } from './actions';

export type CancelKind = 'record' | 'transfer' | 'inventory';

type Props = {
  documentId: Id;
  kind: CancelKind;
  /** Номер и вид документа для вопроса: «Отменить запись: Списание № 123?». */
  number: number | string;
  typeLabel: string;
  /** Причина обязательна (учредитель, отгрузка, завершённая инвентаризация) или по желанию, а у автора в окне — без поля. */
  reasonRequired: boolean;
};

const ACTIONS = { record: cancelRecordAction, transfer: cancelTransferAction, inventory: cancelInventoryAction } as const;

/**
 * Единая отмена документа (U-27, X4): кнопка → одно подтверждение с последствием → действие домена. Право решает домен;
 * кнопку показывает карточка только тому, кому право есть. Причина — поле над кнопкой, когда она обязательна.
 */
export function CancelControl({ documentId, kind, number, typeLabel, reasonRequired }: Props) {
  const t = useTranslations('docview.cancel');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const send = useCallback(() => ACTIONS[kind]({ documentId, reason: reason.trim() }), [kind, documentId, reason]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { setOpen(false); router.refresh(); } });
  const missingReason = reasonRequired && reason.trim().length === 0;
  const title = kind === 'inventory' ? t('titleInventory', { number }) : t('titleRecord', { type: typeLabel, number });
  const label = t(kind);

  return (
    <div className="space-y-3 print:hidden">
      {reasonRequired && (
        <div>
          <label htmlFor="cancel-reason" className="mb-1 block text-body font-medium">{t('reason')}</label>
          <input id="cancel-reason" name="cancelReason" className={INPUT} maxLength={500} value={reason} placeholder={t('reasonRequired')}
            aria-invalid={Boolean(fieldError('reason'))} onChange={(e) => setReason(e.target.value)} />
          <FieldError messageKey={fieldError('reason')} />
        </div>
      )}
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} disabled={missingReason} onClick={() => setOpen(true)}>{label}</button>
      <FormStatus state={state} onRetry={retry} />
      <ConfirmSheet open={open} onClose={() => setOpen(false)} onConfirm={() => void submit()} title={title} consequence={t('consequence')}
        confirmLabel={label} cancelLabel={t('back')} busy={state.kind === 'sending'} />
    </div>
  );
}
