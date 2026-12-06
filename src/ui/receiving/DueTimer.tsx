'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { TONE_CLASSES } from '@/ui/kit/tone';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Таймер «Ждут приёмки» (§9): «осталось 5 ч» / «просрочено на 3 ч»; первый кадр — от времени сервера, дальше раз в минуту. */
export function DueTimer({ dueAt, now }: { dueAt: string; now: string }) {
  const t = useTranslations('receiving.ui.home');
  const [current, setCurrent] = useState(() => Date.parse(now));
  useEffect(() => {
    const id = setInterval(() => setCurrent(Date.now()), MINUTE);
    return () => clearInterval(id);
  }, []);
  const left = Date.parse(dueAt) - current;
  const span = Math.abs(left);
  const time = span >= HOUR ? t('hours', { n: Math.floor(span / HOUR) }) : t('minutes', { n: Math.max(1, Math.floor(span / MINUTE)) });
  const overdue = left < 0;
  return (
    <span className={`inline-block rounded-full border px-3 py-1 text-body font-medium ${overdue ? TONE_CLASSES.bad : TONE_CLASSES.transit}`}>
      {overdue ? t('overdue', { time }) : t('left', { time })}
    </span>
  );
}
