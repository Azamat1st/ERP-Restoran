'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { drafts } from './drafts';
import { useMounted } from './online';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, TONE_CLASSES } from './tone';

/** «Продолжить черновик?» при возврате на форму с сохранённым черновиком. */
export function DraftPrompt<T>({ draftKey, onRestore, onDiscard }: { draftKey: string; onRestore: (value: T) => void; onDiscard: () => void }) {
  const t = useTranslations('common.draft');
  const mounted = useMounted();
  const [answered, setAnswered] = useState(false);
  const stored = mounted && !answered ? drafts.load<T>(draftKey) : null;
  if (stored === null) return null;
  return (
    <div role="dialog" aria-label={t('prompt')} className={`mb-4 space-y-3 rounded-control border p-4 ${TONE_CLASSES.warn}`}>
      <p className="text-body font-medium">{t('prompt')}</p>
      <div className="flex gap-2">
        <button type="button" className={PRIMARY_BUTTON} onClick={() => { setAnswered(true); onRestore(stored); }}>
          {t('restore')}
        </button>
        <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => { drafts.clear(draftKey); setAnswered(true); onDiscard(); }}>
          {t('discard')}
        </button>
      </div>
    </div>
  );
}
