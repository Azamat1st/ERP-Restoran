import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { DEFAULT_SETUP_LOCATIONS, isSetupDone } from '@/domain/identity';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { SetupForm } from './SetupForm';

export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  const t = await getTranslations('identity.setup');
  if (await isSetupDone()) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-bold">{t('done')}</h1>
        <Link href="/login" className={PRIMARY_BUTTON}>{t('toLogin')}</Link>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-md p-4 pb-16">
      <h1 className="mb-2 text-2xl font-bold">{t('title')}</h1>
      <p className="mb-4 text-base text-gray-700">{t('intro')}</p>
      <SetupForm defaults={DEFAULT_SETUP_LOCATIONS} />
    </main>
  );
}
