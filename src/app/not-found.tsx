import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';

/** Страницы нет (404): понятный текст и одна кнопка «На главную» вместо английской заглушки Next. */
export default async function NotFoundPage() {
  const t = await getTranslations();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-h1">{t('docview.notFound.title')}</h1>
      <p className="text-body text-ink-muted">{t('docview.notFound.text')}</p>
      <Link href="/" className={PRIMARY_BUTTON}>{t('common.action.toHome')}</Link>
    </main>
  );
}
