'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { logoutEverywhereAction } from './actions';

/** Кнопка «Выйти со всех устройств» с подтверждением: необратимо для чужих телефонов, поэтому через `ConfirmSheet` (X1). */
export function LogoutEverywhere({ userId }: { userId?: Id }) {
  const t = useTranslations('sessions.devices');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [revoked, setRevoked] = useState<number | null>(null);
  const send = useCallback(() => logoutEverywhereAction({ userId }), [userId]);
  const { state, submit, retry } = useSubmit(send, { onDone: (data) => { setOpen(false); setRevoked(data.revoked); router.refresh(); } });
  return (
    <div className="space-y-3">
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => { setRevoked(null); setOpen(true); }}>{t('logoutAll')}</button>
      <FormStatus state={state} onRetry={retry} />
      {revoked !== null && <p role="status" className="text-body text-ink-muted">{t('done', { count: revoked })}</p>}
      <ConfirmSheet open={open} onClose={() => setOpen(false)} onConfirm={() => void submit()} title={t('logoutAllTitle')}
        consequence={t('logoutAllConsequence')} confirmLabel={t('logoutAllConfirm')} cancelLabel={t('back')} busy={state.kind === 'sending'} />
    </div>
  );
}
