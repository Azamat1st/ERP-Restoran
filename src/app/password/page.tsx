import { getTranslations } from 'next-intl/server';
import { getSessionState } from '@/ui/identity/server';
import { PasswordForm } from './PasswordForm';

/** Смена пароля: после временного — единственный доступный экран (§5). */
export default async function PasswordPage() {
  const { session } = await getSessionState();
  if (!session) return null;
  const t = await getTranslations('identity.password');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-h1 font-bold">{t('title')}</h1>
      <p className="text-body text-ink-muted">{t('hint')}</p>
      <PasswordForm />
    </main>
  );
}
