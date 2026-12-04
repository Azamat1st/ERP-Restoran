import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { PRIMARY_BUTTON } from './tone';

/** «Нет доступа» со ссылкой на главную (§13 «Сбой»). */
export async function NoAccess() {
  const t = await getTranslations('common');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">{t('noAccess.title')}</h1>
      <p className="text-lg text-gray-700">{t('noAccess.text')}</p>
      <Link href="/" className={PRIMARY_BUTTON}>
        {t('action.toHome')}
      </Link>
    </main>
  );
}
