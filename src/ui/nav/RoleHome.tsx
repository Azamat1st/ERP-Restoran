import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/domain/platform/types';
import { countMyTasks, listMyTasks } from '@/domain/reports';
import { currentCtx } from '@/ui/identity/server';
import { ActionRow } from '@/ui/kit/ActionRow';
import { KpiCard } from '@/ui/kit/KpiCard';
import { Screen } from '@/ui/kit/Screen';
import { Tile } from '@/ui/kit/Tile';
import { TodayList } from '@/ui/kit/TodayList';
import { TODAY_LIMIT } from '@/ui/kit/todayLimit';
import { navFor } from './navFor';
import { navForCtx } from './server';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { taskTitleValues } from './taskTitle';

/** Главная «как Яндекс Go» (U.3.5): переключатель → одна чёрная карточка → строка действия → «Сегодня» (≤ 3) → плитки (≤ 8). */
export async function RoleHome({ titleKey, card }: { titleKey: string; card?: { labelKey: string; value: number; href: string } }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { kind, allowed } = navForCtx(ctx, null);
  const nav = navFor(kind, new Set(allowed));
  const [t, tr, locale, settings, tasks, total] = await Promise.all([
    getTranslations('nav.home'), getTranslations(), getLocale(), getSettings(), listMyTasks(ctx, { limit: TODAY_LIMIT }), countMyTasks(ctx),
  ]);
  const at = (iso: string | null) => (iso ? formatDateTime(iso, { locale: locale as Locale, timeZone: settings.timezone }) : undefined);
  const today = (tasks.ok ? tasks.data.items : []).map((row) => ({
    id: row.id, title: tr(row.titleKey, taskTitleValues(row.titleValues)), source: tr(`nav.tasksPage.group.${row.group}`), due: at(row.at), overdue: row.overdue, href: row.href,
  }));
  return (
    <Screen titleKey={titleKey}>
      <div className="flex flex-col gap-4">
        <div className="on-dark rounded-control bg-night p-1 lg:hidden"><WorkspaceSwitcher /></div>
        <KpiCard variant="dark" label={card ? tr(card.labelKey) : t('cardTasks')} value={String(card ? card.value : total)} href={card?.href ?? '/tasks'} testId="home-card" />
        {nav.actionRow && <ActionRow label={tr(nav.actionRow.labelKey)} icon={nav.actionRow.icon} href={nav.actionRow.href} tourId="action-row" />}
        <TodayList tasks={today} total={total} allHref="/tasks" />
        {nav.tiles.length > 0 && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {nav.tiles.slice(0, 8).map((tile) => <Tile key={tile.id} id={tile.id} href={tile.href} icon={tile.icon} label={tr(tile.labelKey)} />)}
          </div>
        )}
      </div>
    </Screen>
  );
}
