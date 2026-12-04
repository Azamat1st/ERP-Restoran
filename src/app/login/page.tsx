import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { LocaleSwitch } from '@/ui/identity/LocaleSwitch';
import { getSessionState } from '@/ui/identity/server';
import { LoginForm } from './LoginForm';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { setupDone, session } = await getSessionState();
  if (!setupDone) redirect('/setup');
  if (session && !session.mustChangePassword) redirect('/');
  const [t, settings, { next }] = await Promise.all([getTranslations('identity.login'), getSettings(), searchParams]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <LocaleSwitch signedIn={false} />
      <LoginForm next={next ?? null} timeZone={settings.timezone} />
    </main>
  );
}
