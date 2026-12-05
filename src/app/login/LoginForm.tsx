'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { forgetOfflineUser } from '@/offline/reset';
import { loginAction } from '@/ui/identity/actions';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

export function LoginForm({ next, timeZone }: { next: string | null; timeZone: string }) {
  const t = useTranslations('identity.login');
  const locale = useLocale() as Locale;
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const { state, submit, retry } = useSubmit(() => loginAction({ login, password, next }), {
    onDone: (data) => window.location.assign(data.redirectTo),
  });
  const retryAt = state.kind === 'invalid' && state.error.code === 'RATE_LIMITED' ? String(state.error.meta?.retryAt ?? '') : null;
  return (
    // Офлайн-данные прошлого пользователя (§15) стираются до запроса входа: после ответа переход должен быть синхронным,
    // иначе обновление /login с новой сессией уводит на главную мимо next.
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void forgetOfflineUser().then(submit); }}>
      <FormStatus state={state} onRetry={retry} />
      {retryAt && <p role="alert" className={`rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>{t('lockedUntil', { time: formatDateTime(retryAt, { locale, timeZone }) })}</p>}
      <div>
        <label htmlFor="login" className="mb-1 block text-body font-medium">{t('login')}</label>
        <input id="login" className={INPUT} autoComplete="username" autoCapitalize="none" value={login} onChange={(e) => setLogin(e.target.value)} />
      </div>
      <div>
        <label htmlFor="password" className="mb-1 block text-body font-medium">{t('password')}</label>
        <input id="password" type="password" className={INPUT} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('submit')}</button>
    </form>
  );
}
