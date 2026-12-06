'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { LOCALES, type Locale } from '@/domain/platform/types';
import { setLocaleCookie } from '@/i18n/actions';
import { setLocaleAction } from './actions';

/** Переключатель языка: до входа — cookie locale (экран входа), после — профиль (история 96). */
export function LocaleSwitch({ signedIn }: { signedIn: boolean }) {
  const t = useTranslations('identity');
  const current = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  const choose = (locale: Locale) => start(async () => {
    if (signedIn) await setLocaleAction(locale);
    else await setLocaleCookie(locale);
    router.refresh();
  });
  return (
    <div role="group" aria-label={t('login.language')} className="flex gap-2">
      {LOCALES.map((locale) => (
        <button key={locale} type="button" disabled={pending} aria-pressed={current === locale} onClick={() => choose(locale)}
          className={`min-h-12 flex-1 rounded-control border px-4 text-body ${current === locale ? 'border-ink font-semibold' : 'border-line-input'}`}>
          {t(`localeName.${locale}`)}
        </button>
      ))}
    </div>
  );
}
