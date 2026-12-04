import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getPurchaserHome } from '@/domain/purchasing';
import { PurchaserOffline } from '@/offline/PurchaserOffline';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { Screen } from '@/ui/kit/Screen';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { purchaserAccess } from './access';
import { TaskBoard } from './TaskBoard';

/** Главная закупщика (§13): «Спросили: …» первой, «Мои задачи», «В пути: N», две кнопки закупки, ниже — закупки, остатки, цены. */
export default async function PurchaserHomePage() {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const [home, settings, t] = await Promise.all([getPurchaserHome(access.data), getSettings(), getTranslations('purchasing.ui.home')]);
  if (!home.ok) throw new Error(`purchaser home: ${home.error.code}`);
  const { explanationsRequested: asked, tasks, inTransitCount } = home.data;
  return (
    <Screen titleKey="purchasing.ui.home.title">
      <div className="space-y-6">
        <PurchaserOffline userId={access.data.actor.userId} timeZone={settings.timezone} />
        {asked.length > 0 && (
          <section aria-labelledby="asked" className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
            <h2 id="asked" className="text-lg font-semibold">{t('asked', { count: asked.length })}</h2>
            {asked.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />)}
          </section>
        )}
        <TaskBoard tasks={tasks} meId={access.data.actor.userId} />
        <Link href="/p/purchases" className="block rounded-xl border border-gray-200 bg-white p-4 text-base font-semibold">
          {t('inTransit', { count: inTransitCount })}
        </Link>
        <div className="grid gap-3">
          <Link href="/p/purchase?kind=self" className={PRIMARY_BUTTON}>{t('newPurchase')}</Link>
          <Link href="/p/purchase?kind=supplier_order" className={PRIMARY_BUTTON}>{t('newOrder')}</Link>
        </div>
        <nav aria-label={t('more')} className="grid gap-2">
          <Link href="/p/purchases" className={SECONDARY_BUTTON}>{t('myPurchases')}</Link>
          <Link href="/p/stock" className={SECONDARY_BUTTON}>{t('stock')}</Link>
          <Link href="/p/prices" className={SECONDARY_BUTTON}>{t('prices')}</Link>
        </nav>
      </div>
    </Screen>
  );
}
