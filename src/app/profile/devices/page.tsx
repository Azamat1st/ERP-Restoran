import { getTranslations } from 'next-intl/server';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { DevicesSection } from '../DevicesSection';

/** Входы чужой учётки (M-4): `?user=<id>`; учредителю — да, остальным домен отвечает FORBIDDEN. Свои входы — в Профиле. */
export default async function DevicesPage({ searchParams }: { searchParams: Promise<{ user?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { user } = await searchParams;
  if (user && user !== ctx.actor.userId && ctx.actor.role !== 'admin') return <NoAccess />;
  const t = await getTranslations('sessions.devices');
  return (
    <Screen titleKey="sessions.devices.title" backHref="/profile">
      <div className="space-y-4">
        {user && user !== ctx.actor.userId && <p className="text-body text-ink-muted">{t('hintOther')}</p>}
        <DevicesSection ctx={ctx} userId={user} />
      </div>
    </Screen>
  );
}
