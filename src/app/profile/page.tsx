import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { LogoutForm } from '@/offline/LogoutForm';
import { AdminSendButton } from '@/ui/feedback/AdminSendButton';
import { logoutAction } from '@/ui/identity/actions';
import { LocaleSwitch } from '@/ui/identity/LocaleSwitch';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { DevicesSection } from './DevicesSection';

/**
 * Профиль (U-10, M-4): кто я, язык, «Входы и устройства», подсказка для iPhone, смена пароля, выход.
 * Профиль открывается одним нажатием у всех ролей, включая учредителя (пункт «Профиль» в нижнем меню).
 */
export default async function ProfilePage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const locs = ctx.actor.locationId ? await listLocations(ctx, {}) : null;
  const location = locs?.ok ? locs.data.find((l) => l.id === ctx.actor.locationId)?.name : null;
  return (
    <Screen titleKey="identity.profile.title">
      <div className="space-y-6">
        <section className="rounded-card bg-white p-4">
          <p className="text-h2">{ctx.actor.fullName}</p>
          <p className="text-body text-ink-muted">{t('identity.profile.role')}: {t(`common.role.${ctx.actor.role}`)}{location ? ` · ${location}` : ''}</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-h2">{t('identity.profile.language')}</h2>
          <LocaleSwitch signedIn />
        </section>
        {/* TOUR-RESTART: сюда таск 21 кладёт «Пройти знакомство заново» (между языком и входами). */}
        <DevicesSection ctx={ctx} />
        <section className="space-y-2">
          {ctx.actor.role !== 'admin' && <AdminSendButton />}
          {ctx.actor.role !== 'admin' && <Link href="/profile/suggestions" className={`${SECONDARY_BUTTON} w-full`}>{t('feedback.mine.title')}</Link>}
          <Link href="/password" className={`${SECONDARY_BUTTON} w-full`}>{t('identity.profile.changePassword')}</Link>
        </section>
        <p className="rounded-card bg-grey-tag p-3 text-body text-grey-tag-text">{t('identity.profile.iphoneHint')}</p>
        <LogoutForm action={logoutAction}>
          <button type="submit" className={`${SECONDARY_BUTTON} w-full`}>{t('identity.profile.logout')}</button>
        </LogoutForm>
      </div>
    </Screen>
  );
}
