'use client';

import { useTranslations } from 'next-intl';
import type { SubmitState } from './submit';
import { SECONDARY_BUTTON, TONE_CLASSES } from './tone';

/** Верх формы: «Нет связи — не отправлено. Повторить», «Что-то пошло не так (код …)», «Проверьте выделенные поля». */
export function FormStatus<T>({ state, onRetry }: { state: SubmitState<T>; onRetry: () => void }) {
  const t = useTranslations();
  if (state.kind === 'offline') {
    return (
      <div role="alert" className={`mb-4 flex items-center justify-between gap-3 rounded-control border p-3 ${TONE_CLASSES.bad}`}>
        <span className="text-body font-medium">{t('common.network.notSent')}</span>
        <button type="button" onClick={onRetry} className={SECONDARY_BUTTON}>
          {t('common.action.retry')}
        </button>
      </div>
    );
  }
  if (state.kind === 'crash') {
    return (
      <div role="alert" className={`mb-4 rounded-control border p-3 text-body ${TONE_CLASSES.bad}`}>
        {t('common.form.crash', { code: state.code })}
      </div>
    );
  }
  if (state.kind === 'invalid') {
    const hasFields = Object.keys(state.error.fields ?? {}).length > 0;
    return (
      <div role="alert" className={`mb-4 rounded-control border p-3 text-body ${TONE_CLASSES.bad}`}>
        {hasFields ? t('common.form.checkFields') : t(state.error.messageKey)}
      </div>
    );
  }
  return null;
}
