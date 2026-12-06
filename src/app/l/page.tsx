import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import type { Locale } from '@/domain/platform/types';
import { countMyTasks, listMyTasks } from '@/domain/reports';
import { formatDateTime } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { ActionRow } from '@/ui/kit/ActionRow';
import { KpiCard } from '@/ui/kit/KpiCard';
import { Screen } from '@/ui/kit/Screen';
import { TodayList } from '@/ui/kit/TodayList';
import { TODAY_LIMIT } from '@/ui/kit/todayLimit';
import { navFor } from '@/ui/nav/navFor';
import { navForCtx } from '@/ui/nav/server';
import { WorkspaceSwitcher } from '@/ui/nav/WorkspaceSwitcher';
import { homeTiles, MAX_HOME_TILES } from './homeLayout';
import { PointTiles } from './PointTiles';
import { taskTitleValues } from '@/ui/nav/taskTitle';

/** Плитки реестра меню, которых нет среди операций точки: отчёт дня, расходы, сотрудники (готовые). */
const REGISTRY_TILE_IDS = ['pt_report', 'pt_expenses', 'pt_staff'];

/**
 * Главная точки «как Яндекс Go» (U.3.5): переключатель → чёрная карточка → строка действия → «Сегодня» (≤ 3) → плитки (≤ 8).
 * Ресторан и Маркет: «Ждут приёмки: N» и «Новая заявка»; склад и цех: «Собрать заявок: N» и «Собрать заявку» / «Выпуск».
 * Число на карточке — длина списка по ссылке (один источник «Задач»).
 */
export default async function PointHomePage() {
  const ctx = await currentCtx();
  if (!ctx?.actingLocationId) return null;
  const [home, settings, locale, t, tr, tasks, total] = await Promise.all([
    getLocationHome(ctx), getSettings(), getLocale() as Promise<Locale>, getTranslations('movement.home'), getTranslations(),
    listMyTasks(ctx, { limit: TODAY_LIMIT }), countMyTasks(ctx),
  ]);
  if (!home.ok) throw new Error(`point home: ${home.error.code}`);
  const { awaiting, toPick, location } = home.data;
  const { kind, allowed, cexKind } = navForCtx(ctx, location.type, location.cexKind ?? null);
  const nav = navFor(kind, new Set(allowed), { cexKind });
  const isStock = location.type === 'warehouse' || location.type === 'cex';
  const at = (iso: string | null) => (iso ? formatDateTime(iso, { locale, timeZone: settings.timezone }) : undefined);
  const today = (tasks.ok ? tasks.data.items : []).map((row) => ({
    id: row.id, title: tr(row.titleKey, taskTitleValues(row.titleValues)), source: tr(`nav.tasksPage.group.${row.group}`), due: at(row.at), overdue: row.overdue, href: row.href,
  }));
  const card = isStock
    ? { label: t('cardPick'), value: toPick.length, href: '/tasks?source=movement.pick' }
    : { label: t('cardAwaiting'), value: awaiting.length, href: '/tasks?source=receiving.await' };
  // Склад: «Собрать заявку» ведёт в первую заявку очереди (срочные сверху); пустая очередь — строки нет. Ресторан: сразу в форму новой заявки.
  const action = nav.actionRow && (kind === 'warehouse'
    ? (toPick[0] ? { ...nav.actionRow, href: `/l/pick/${toPick[0].requestId}` } : null)
    : kind === 'restaurant' || kind === 'market' ? { ...nav.actionRow, href: '/l/requests/new' } : nav.actionRow);
  const tiles = homeTiles(location.type, cexKind);
  const extra = isStock ? [] : nav.tiles.filter((tile) => REGISTRY_TILE_IDS.includes(tile.id))
    .map((tile) => ({ id: tile.id, href: tile.href, icon: tile.icon, label: tr(tile.labelKey) }));
  return (
    <Screen titleKey="receiving.ui.home.title">
      <div className="flex flex-col gap-4">
        <div className="on-dark rounded-control bg-night p-1 lg:hidden"><WorkspaceSwitcher /></div>
        <KpiCard variant="dark" label={card.label} value={String(card.value)} href={card.href} testId="home-card" />
        {action && <ActionRow label={tr(action.labelKey)} icon={action.icon} href={action.href} tourId="action-row" />}
        <TodayList tasks={today} total={total} allHref="/tasks" />
        <PointTiles tiles={tiles} awaiting={awaiting.length} extra={extra.slice(0, MAX_HOME_TILES - tiles.length)} />
      </div>
    </Screen>
  );
}
