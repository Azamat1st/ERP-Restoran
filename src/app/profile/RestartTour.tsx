'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { useNav } from '@/ui/nav/useNav';
import { resetToursAction } from '@/ui/tour/actions';

/** «Пройти знакомство заново»: стирает свои отметки и открывает главную — знакомство начнётся там (и в разделах тоже). */
export function RestartTour() {
  const t = useTranslations('tour.restart');
  const nav = useNav();
  const [isBusy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function restart() {
    setBusy(true);
    setFailed(false);
    const result = await resetToursAction();
    if (!result.ok) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // Полная загрузка: отметки приходят вместе со входом, а не отдельным запросом.
    window.location.href = nav?.home?.href ?? '/';
  }

  return (
    <section className="space-y-2" data-tour="restart-tour">
      <h2 className="text-h2">{t('title')}</h2>
      <p className="text-body text-ink-muted">{t('hint')}</p>
      <button type="button" disabled={isBusy} onClick={restart} className={`${SECONDARY_BUTTON} w-full`}>{t('button')}</button>
      {failed && <p role="alert" className={`rounded-control border p-3 text-body ${TONE_CLASSES.bad}`}>{t('failed')}</p>}
    </section>
  );
}
