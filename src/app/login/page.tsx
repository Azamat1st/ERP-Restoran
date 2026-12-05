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
  const [t, settings, { next }] = await Promise.all([getTranslations(), getSettings(), searchParams]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <header className="space-y-1">
        <h1 className="text-h1">{t('identity.login.title')}</h1>
        <p className="text-body text-ink-muted">{t('docview.login.subtitle')}</p>
      </header>
      <LoginForm next={next ?? null} timeZone={settings.timezone} />
      <LocaleSwitch signedIn={false} />
    </main>
  );
}
