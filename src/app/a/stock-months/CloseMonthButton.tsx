'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { closeStockMonthAction } from './actions';

/** Кнопка «Закрыть месяц» с подтверждением последствия: закрытый месяц правят только по разрешению учредителя (необратимо). */
export function CloseMonthButton({ month, monthText }: { month: string; monthText: string }) {
  const t = useTranslations('movement.stockMonth.ui');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const send = useCallback(() => closeStockMonthAction({ month }), [month]);
  const { state, submit, retry } = useSubmit(send, { onDone: () => { setOpen(false); router.refresh(); } });
  return (
    <div className="space-y-2">
      <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(true)}>{t('close')}</button>
      <FormStatus state={state} onRetry={retry} />
      <ConfirmSheet open={open} onClose={() => setOpen(false)} onConfirm={() => void submit()} title={t('closeTitle', { month: monthText })}
        consequence={t('closeConsequence', { month: monthText })} confirmLabel={t('close')} cancelLabel={t('back')} busy={state.kind === 'sending'} />
    </div>
  );
}
