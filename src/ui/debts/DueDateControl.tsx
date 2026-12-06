'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useId, useState } from 'react';
import type { Id, LocalDate } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { OverflowMenu } from '@/ui/kit/OverflowMenu';
import { Sheet } from '@/ui/kit/Sheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { setInvoiceDueDateAction } from './actions';

type Props = {
  invoiceEntryId: Id;
  /** Дата накладной: раньше неё срок не ставится (подсказка поля; проверяет домен). */
  invoiceDate?: LocalDate;
  dueDate: LocalDate | null;
  /** `menu` — «⋯» строки долга; `button` — кнопка в блоке оплаты карточки закупки. */
  variant: 'menu' | 'button';
};

/** «Изменить срок» оплаты накладной (R37): лист с датой и «Сохранить». Кому показывать — решает экран по праву `debts.due_date`. */
export function DueDateControl({ invoiceEntryId, invoiceDate, dueDate, variant }: Props) {
  const t = useTranslations('debts.ui');
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === 'menu'
        ? <OverflowMenu items={[{ id: 'change-due', label: t('changeDue'), icon: 'calendar', onSelect: () => setOpen(true) }]} />
        : <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setOpen(true)}>{t('changeDue')}</button>}
      {/* Лист монтируется заново на каждое открытие: новый ключ повтора — новая поправка, повтор внутри открытия — тот же ключ. */}
      {open && <DueDateSheet invoiceEntryId={invoiceEntryId} invoiceDate={invoiceDate} dueDate={dueDate} onClose={() => setOpen(false)} />}
    </>
  );
}

function DueDateSheet({ invoiceEntryId, invoiceDate, dueDate, onClose }: Omit<Props, 'variant'> & { onClose: () => void }) {
  const t = useTranslations('debts.ui');
  const router = useRouter();
  const inputId = useId();
  const [date, setDate] = useState<string>(dueDate ?? '');
  const send = useCallback((key: string) => setInvoiceDueDateAction(key, { invoiceEntryId, dueDate: date }), [invoiceEntryId, date]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => { onClose(); router.refresh(); } });
  const footer = (
    <div className="space-y-2">
      <FormStatus state={state} onRetry={retry} />
      <button type="button" className={PRIMARY_BUTTON} disabled={date === '' || state.kind === 'sending'} onClick={() => void submit()}>{t('save')}</button>
    </div>
  );
  return (
    <Sheet open onClose={onClose} title={t('changeDue')} footer={footer}>
      <div className="space-y-2" data-testid="due-date-sheet">
        <label htmlFor={inputId} className="block text-body font-medium">{t('dueDate')}</label>
        <input id={inputId} type="date" name="dueDate" data-autofocus min={invoiceDate} value={date} className={INPUT}
          aria-invalid={Boolean(fieldError('dueDate'))} onChange={(e) => setDate(e.target.value)} />
        <FieldError messageKey={fieldError('dueDate')} />
      </div>
    </Sheet>
  );
}
