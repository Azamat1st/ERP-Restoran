'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';

/** Ошибка сервера: «Что-то пошло не так» и код обращения — id записи в логе сервера (§13 «Сбой»). Две кнопки: повторить и на главную. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations('common');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-h1">{t('errorPage.title')}</h1>
      <p className="text-body text-ink-muted">{t('errorPage.code', { code: error.digest ?? '—' })}</p>
      <button type="button" onClick={reset} className={PRIMARY_BUTTON}>{t('errorPage.retry')}</button>
      <Link href="/" className={SECONDARY_BUTTON}>{t('action.toHome')}</Link>
    </main>
  );
}
