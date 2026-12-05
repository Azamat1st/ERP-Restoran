'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import type { Locale, LocationType } from '@/domain/platform/types';
import { setupAction } from '@/ui/identity/actions';
import { LocaleSwitch } from '@/ui/identity/LocaleSwitch';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';

type Row = { key: number; name: string; type: LocationType; original: string };
const noSubscribe = () => () => {};

export function SetupForm({ defaults }: { defaults: { name: string; type: LocationType }[] }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [admin, setAdmin] = useState({ fullName: '', login: '', password: '' });
  // Пояс по умолчанию — пояс браузера (§5); на сервере его нет, поэтому через внешнее хранилище, а не эффект.
  const browserTimezone = useSyncExternalStore(noSubscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => '');
  const [typedTimezone, setTimezone] = useState<string | null>(null);
  const timezone = typedTimezone ?? browserTimezone;
  const [currency, setCurrency] = useState('RUB');
  const [rows, setRows] = useState<Row[]>(() => defaults.map((d, i) => ({ key: i, name: d.name, type: d.type, original: d.name })));

  const { state, submit, retry, fieldError } = useSubmit(() => setupAction({
    admin: { ...admin, locale }, timezone, currency,
    locations: rows.map((r) => ({ name: r.name, type: r.type, isPlaceholderName: r.name.trim() === r.original })),
  }), { onDone: (data) => window.location.assign(data.redirectTo) });

  const field = (name: keyof typeof admin, labelKey: string, type = 'text') => (
    <div>
      <label htmlFor={`setup-${name}`} className="mb-1 block text-body font-medium">{t(labelKey)}</label>
      <input id={`setup-${name}`} type={type} className={INPUT} autoComplete="off" aria-invalid={Boolean(fieldError(`admin.${name}`))}
        value={admin[name]} onChange={(e) => setAdmin((a) => ({ ...a, [name]: e.target.value }))} />
      <FieldError messageKey={fieldError(`admin.${name}`)} />
    </div>
  );

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      <LocaleSwitch signedIn={false} />
      <h2 className="text-h2 font-semibold">{t('identity.setup.admin')}</h2>
      {field('fullName', 'identity.setup.fullName')}
      {field('login', 'identity.setup.login')}
      {field('password', 'identity.setup.password', 'password')}
      <div>
        <label htmlFor="setup-timezone" className="mb-1 block text-body font-medium">{t('identity.setup.timezone')}</label>
        <input id="setup-timezone" className={INPUT} value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        <FieldError messageKey={fieldError('timezone')} />
      </div>
      <div>
        <label htmlFor="setup-currency" className="mb-1 block text-body font-medium">{t('identity.setup.currency')}</label>
        <input id="setup-currency" className={INPUT} value={currency} onChange={(e) => setCurrency(e.target.value)} />
        <FieldError messageKey={fieldError('currency')} />
      </div>
      <h2 className="text-h2 font-semibold">{t('identity.setup.locations')}</h2>
      <p className="text-body text-ink-muted">{t('identity.setup.locationsHint')}</p>
      <FieldError messageKey={fieldError('locations')} />
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={row.key} className="flex items-start gap-2">
            <div className="flex-1">
              <input aria-label={`${t(`common.locationType.${row.type}`)} ${index + 1}`} className={INPUT} value={row.name}
                onChange={(e) => setRows((rs) => rs.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))} />
              <span className="text-body text-ink-muted">{t(`common.locationType.${row.type}`)}{row.name.trim() === row.original ? ` · ${t('catalog.location.placeholder')}` : ''}</span>
              <FieldError messageKey={fieldError(`locations.${index}.name`)} />
            </div>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setRows((rs) => rs.filter((r) => r.key !== row.key))}>{t('common.action.remove')}</button>
          </li>
        ))}
      </ul>
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('identity.setup.submit')}</button>
    </form>
  );
}
