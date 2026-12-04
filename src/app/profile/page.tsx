import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { LogoutForm } from '@/offline/LogoutForm';
import { logoutAction } from '@/ui/identity/actions';
import { LocaleSwitch } from '@/ui/identity/LocaleSwitch';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

/** Профиль: язык (сразу на весь интерфейс), подсказка для iPhone, смена пароля, выход (истории 91, 96). */
export default async function ProfilePage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const locs = ctx.actor.locationId ? await listLocations(ctx, {}) : null;
  const location = locs?.ok ? locs.data.find((l) => l.id === ctx.actor.locationId)?.name : null;
  return (
    <Screen titleKey="identity.profile.title">
      <div className="space-y-6">
        <section>
          <p className="text-xl font-semibold">{ctx.actor.fullName}</p>
          <p className="text-base text-gray-700">{t('identity.profile.role')}: {t(`common.role.${ctx.actor.role}`)}{location ? ` · ${location}` : ''}</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t('identity.profile.language')}</h2>
          <LocaleSwitch signedIn />
        </section>
        <p className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-base">{t('identity.profile.iphoneHint')}</p>
        {ctx.actor.role !== 'admin' && <Link href="/profile/suggestions" className={SECONDARY_BUTTON}>{t('feedback.mine.title')}</Link>}
        <Link href="/password" className={SECONDARY_BUTTON}>{t('identity.profile.changePassword')}</Link>
        <LogoutForm action={logoutAction}>
          <button type="submit" className={`${SECONDARY_BUTTON} w-full`}>{t('identity.profile.logout')}</button>
        </LogoutForm>
      </div>
    </Screen>
  );
}
