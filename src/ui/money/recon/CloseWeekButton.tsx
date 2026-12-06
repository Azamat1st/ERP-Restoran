'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit, type ActionResponse } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

/** Закрытие недели банка необратимо (отчёты дня запираются): кнопка открывает подтверждение с последствием, действие уходит только по «Закрыть». */
export function CloseWeekButton({ labelKey, period, action }: { labelKey: string; period: string; action: () => Promise<ActionResponse<unknown>> }) {
  const t = useTranslations();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const { state, submit, retry } = useSubmit(() => action(), { onDone: () => { setConfirming(false); router.refresh(); } });
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" onClick={() => setConfirming(true)} className={SECONDARY_BUTTON}>{t(labelKey)}</button>
      <ConfirmSheet open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void submit()} busy={state.kind === 'sending'}
        title={t('bank.week.closeQuestion', { period })} consequence={t('bank.week.closeConsequence')} confirmLabel={t(labelKey)} />
      {state.kind === 'invalid'
        ? <p role="alert" className="text-small text-red-text">{t(state.error.messageKey, state.error.meta as Record<string, string | number> | undefined)}</p>
        : state.kind !== 'done' && <FormStatus state={state} onRetry={retry} />}
    </span>
  );
}
