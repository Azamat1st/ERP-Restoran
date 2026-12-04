import { getTranslations } from 'next-intl/server';

// Заготовка «/»: переход на главную роли сделает таск 02.
export default async function HomePage() {
  const t = await getTranslations('common');
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-bold">{t('app.name')}</h1>
    </main>
  );
}
