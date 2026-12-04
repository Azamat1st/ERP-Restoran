'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { changePasswordAction } from '@/ui/identity/actions';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';

export function PasswordForm() {
  const t = useTranslations('identity.password');
  const [v, setV] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const mismatch = v.repeat !== '' && v.repeat !== v.newPassword;
  const { state, submit, retry, fieldError } = useSubmit(
    () => changePasswordAction({ currentPassword: v.currentPassword, newPassword: v.newPassword }),
    { onDone: () => window.location.assign('/') },
  );
  const input = (name: keyof typeof v, labelKey: string, error: string | null) => (
    <div>
      <label htmlFor={`pw-${name}`} className="mb-1 block text-base font-medium">{t(labelKey)}</label>
      <input id={`pw-${name}`} type="password" className={INPUT} aria-invalid={Boolean(error)} autoComplete={name === 'currentPassword' ? 'current-password' : 'new-password'}
        value={v[name]} onChange={(e) => setV((s) => ({ ...s, [name]: e.target.value }))} />
      <FieldError messageKey={error} />
    </div>
  );
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!mismatch) void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      {input('currentPassword', 'current', fieldError('currentPassword'))}
      {input('newPassword', 'new', fieldError('newPassword'))}
      {input('repeat', 'repeat', mismatch ? 'identity.password.mismatch' : null)}
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending' || mismatch}>{t('submit')}</button>
    </form>
  );
}
