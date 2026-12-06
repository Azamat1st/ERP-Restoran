import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { getMyAdvance } from '@/domain/payables';
import { getPurchaserHome } from '@/domain/purchasing';
import { assignedToOther } from '@/domain/purchasing/types';
import { countMyTasks, listMyTasks } from '@/domain/reports';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { PurchaserOffline } from '@/offline/PurchaserOffline';
import { currentCtx } from '@/ui/identity/server';
import { ActionRow } from '@/ui/kit/ActionRow';
import { KpiCard } from '@/ui/kit/KpiCard';
import { Screen } from '@/ui/kit/Screen';
import { TODAY_LIMIT } from '@/ui/kit/todayLimit';
import { Tile } from '@/ui/kit/Tile';
import { TodayList } from '@/ui/kit/TodayList';
import { navFor } from '@/ui/nav/navFor';
import { navForCtx } from '@/ui/nav/server';
import { WorkspaceSwitcher } from '@/ui/nav/WorkspaceSwitcher';
import { purchaserAccess } from './access';
import { taskTitleValues } from '@/ui/nav/taskTitle';

const MAX_TILES = 8;

/**
 * Главная закупщика «как Яндекс Go» (U.3.5): состояние сети и очереди → одна чёрная карточка «Закупить: N» → «Новая закупка»
 * → «Сегодня» (≤ 3) → плитки. Число на карточке равно строкам списка `/p/tasks`.
 */
export default async function PurchaserHomePage() {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { kind, allowed } = navForCtx(ctx, null);
  const nav = navFor(kind, new Set(allowed));
  const [home, settings, locale, t, tr, today, total, advance] = await Promise.all([
    getPurchaserHome(access.data), getSettings(), getLocale(), getTranslations('purchasing.ui.home'), getTranslations(),
    listMyTasks(ctx, { limit: TODAY_LIMIT }), countMyTasks(ctx), getMyAdvance(access.data),
  ]);
  const onHand = advance.ok && advance.data && !advance.data.awaitingReceive && advance.data.status !== 'issued' ? advance.data.balance : 0;
  if (!home.ok) throw new Error(`purchaser home: ${home.error.code}`);
  const at = (iso: string | null) => (iso ? formatDateTime(iso, { locale: locale as Locale, timeZone: settings.timezone }) : undefined);
  const cards = (today.ok ? today.data.items : []).map((row) => ({
    id: row.id, title: tr(row.titleKey, taskTitleValues(row.titleValues)), source: tr(`nav.tasksPage.group.${row.group}`), due: at(row.at), overdue: row.overdue, href: row.href,
  }));
  return (
    <Screen titleKey="purchasing.ui.home.title">
      <div className="flex flex-col gap-4">
        <div className="on-dark rounded-control bg-night p-1 lg:hidden"><WorkspaceSwitcher /></div>
        <PurchaserOffline userId={access.data.actor.userId} timeZone={settings.timezone} />
        <KpiCard variant="dark" label={t('cardTasks')} value={String(home.data.tasks.filter((x) => !assignedToOther(x, access.data.actor.userId)).length)} href="/p/tasks" testId="home-card" />
        <KpiCard variant="mint" label={tr('advances.ui.homeCard')} value={formatMoney(Math.max(onHand, 0), { locale: locale as Locale, symbol: settings.currencySymbol })} href="/p/advance" testId="advance-card" />
        {nav.actionRow && <ActionRow label={tr(nav.actionRow.labelKey)} icon={nav.actionRow.icon} href={nav.actionRow.href} tourId="action-row" />}
        <TodayList tasks={cards} total={total} allHref="/tasks" />
        {nav.tiles.length > 0 && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {nav.tiles.slice(0, MAX_TILES).map((tile) => <Tile key={tile.id} id={tile.id} href={tile.href} icon={tile.icon} label={tr(tile.labelKey)} />)}
          </div>
        )}
      </div>
    </Screen>
  );
}
