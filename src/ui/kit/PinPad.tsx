'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Result } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { isNetworkFailure } from './submit';
import { SECONDARY_BUTTON, TONE_CLASSES } from './tone';

const PIN_MIN = 4;
const PIN_MAX = 6;
// Экран работника: весь текст не меньше 20 px (§13 «Минимализм»).
const PIN_SECONDARY_BUTTON = SECONDARY_BUTTON.replace('text-base', 'text-xl');
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Первая строка: «Вы получаете: <linesSummary>» или свой вопрос `prompt` (например, «Отправить от вашего имени?»). */
type PinPadHeadline =
  | { /** Что получает работник: «Рис 25 кг, Вода 12 шт». */ linesSummary: string; prompt?: never }
  | { linesSummary?: never; prompt: string };

type PinPadProps = PinPadHeadline & {
  workerName: string;
  onSubmit: (pin: string) => Promise<Result<unknown>>;
  onReject: () => void;
  /** Часовой пояс бизнеса (settings.timezone): «PIN закрыт до …» показывается в нём. */
  timeZone: string;
};

/** Экран, повёрнутый к работнику: крупно «Вы получаете: …» (или свой вопрос `prompt`), PIN 4–6 цифр, «Не согласен». */
export function PinPad({ workerName, linesSummary, prompt, onSubmit, onReject, timeZone }: PinPadProps) {
  const t = useTranslations();
  const locale = useLocale();
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const press = (digit: string) => setPin((current) => (current.length < PIN_MAX ? current + digit : current));

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await onSubmit(pin);
      if (result.ok) return;
      const meta = result.error.meta ?? {};
      if (result.error.code === 'PIN_INVALID') setMessage(t('common.pin.attemptsLeft', { count: Number(meta.attemptsLeft ?? 0) }));
      else if (result.error.code === 'RATE_LIMITED') {
        const time = formatDateTime(String(meta.retryAt), { locale: resolveLocale(locale), timeZone });
        setMessage(t('common.pin.lockedUntil', { time }));
      } else setMessage(t(result.error.messageKey));
    } catch (error) {
      setMessage(isNetworkFailure(error) ? t('common.network.notSent') : t('common.form.crash', { code: (error as { digest?: string }).digest ?? 'CLIENT' }));
    } finally {
      setPin('');
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-2xl font-semibold leading-snug">{prompt ?? t('common.pin.youReceive', { summary: linesSummary ?? '' })}</p>
      <p className="text-xl">{t('common.pin.worker', { name: workerName })}</p>
      <p className="text-xl text-gray-600">{t('common.pin.enter')}</p>
      <div aria-label={t('common.pin.enter')} className="flex justify-center gap-3 py-2 text-3xl tracking-widest">
        {Array.from({ length: PIN_MAX }, (_, i) => (
          <span key={i} className={i < pin.length ? 'text-gray-900' : 'text-gray-300'}>●</span>
        ))}
      </div>
      {message && (
        <p role="alert" className={`rounded-xl border p-3 text-xl ${TONE_CLASSES.bad}`}>
          {message}
        </p>
      )}
      <div className="grid grid-cols-3 gap-3">
        {KEYS.map((digit) => (
          <button key={digit} type="button" disabled={busy} onClick={() => press(digit)} className="h-16 rounded-xl border border-gray-300 text-2xl">
            {digit}
          </button>
        ))}
        <button type="button" disabled={busy} onClick={() => setPin((p) => p.slice(0, -1))} className="h-16 rounded-xl border border-gray-300 text-xl">
          {t('common.pin.erase')}
        </button>
        <button type="button" disabled={busy} onClick={() => press('0')} className="h-16 rounded-xl border border-gray-300 text-2xl">
          0
        </button>
        <button
          type="button"
          disabled={busy || pin.length < PIN_MIN}
          onClick={submit}
          className="h-16 rounded-xl bg-gray-900 text-xl font-semibold text-white disabled:opacity-40"
        >
          {t('common.pin.submit')}
        </button>
      </div>
      <button type="button" disabled={busy} onClick={onReject} className={PIN_SECONDARY_BUTTON}>
        {t('common.pin.reject')}
      </button>
    </div>
  );
}
