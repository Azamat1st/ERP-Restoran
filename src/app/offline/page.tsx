import { getTranslations } from 'next-intl/server';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';

/** /offline (§13, §15): переход без сети на то, чего нет в кэше. Без сети работает только закупка. */
export default async function OfflinePage() {
  const t = await getTranslations('offline.page');
  return (
    <main className="mx-auto max-w-md space-y-4 p-4">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p className="text-base">{t('text')}</p>
      <div className="grid gap-2">
        <a href="/p/purchase?kind=self" className={PRIMARY_BUTTON}>{t('purchase')}</a>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- полный переход: без сети его обслуживает service worker */}
        <a href="/" className={SECONDARY_BUTTON}>{t('retry')}</a>
      </div>
    </main>
  );
}
