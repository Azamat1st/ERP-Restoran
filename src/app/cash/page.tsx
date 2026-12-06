import { getLocale, getTranslations } from 'next-intl/server';
import { getCashSummary } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { countMyTasks, listMyTasks } from '@/domain/reports';
import { formatDateTime, formatMoney } from '@/i18n/format';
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
import { taskTitleValues } from '@/ui/nav/taskTitle';

const MAX_TILES = 8;

/**
 * Главная менеджера кассы «как Яндекс Go» (U.3.5): одна чёрная карточка «У меня наличных» (живые деньги на руках) → «В пути» →
 * «Сдать в главную кассу» → «Сегодня» (≤ 3) → плитки. Вторую чёрную карточку не добавлять: «Ждут вас» — в «Сегодня» и на `/tasks`.
 */
export default async function CashHome() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { kind, allowed } = navForCtx(ctx, null);
  const nav = navFor(kind, new Set(allowed));
  const [t, tr, locale, settings, summary, tasks, total] = await Promise.all([
    getTranslations('transfers.home'), getTranslations(), getLocale(), getSettings(), getCashSummary(ctx), listMyTasks(ctx, { limit: TODAY_LIMIT }), countMyTasks(ctx),
  ]);
  const money = (v: number) => formatMoney(v, { locale: locale as Locale, symbol: settings.currencySymbol });
  const at = (iso: string | null) => (iso ? formatDateTime(iso, { locale: locale as Locale, timeZone: settings.timezone }) : undefined);
  const today = (tasks.ok ? tasks.data.items : []).map((row) => ({
    id: row.id, title: tr(row.titleKey, taskTitleValues(row.titleValues)), source: tr(`nav.tasksPage.group.${row.group}`), due: at(row.at), overdue: row.overdue, href: row.href,
  }));
  const s = summary.ok ? summary.data : null;
  return (
    <Screen titleKey="common.role.cash_manager">
      <div className="flex flex-col gap-4">
        <div className="on-dark rounded-control bg-night p-1 lg:hidden"><WorkspaceSwitcher /></div>
        <KpiCard variant="dark" label={t('onHand')} value={money(s?.onHand ?? 0)} href="/cash/book" testId="home-card" />
        {s && <p className="text-small text-ink-muted" data-testid="home-limit">{[t('limit', { amount: money(s.limit) }), s.heldDays > 0 ? t('heldDays', { days: s.heldDays }) : null, s.due ? t('overLimit') : null].filter(Boolean).join(' · ')}</p>}
        <KpiCard variant="light" label={t('inTransit')} value={money(s?.inTransit ?? 0)} href="/cash/transfers" testId="home-in-transit" tourId="in-transit" />
        <ActionRow label={t('handover')} icon="arrow-left-right" href="/cash/transfers" tourId="action-row" />
        <TodayList tasks={today} total={total} allHref="/tasks" />
        {nav.tiles.length > 0 && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {nav.tiles.slice(0, MAX_TILES).map((tile) => <Tile key={tile.id} id={tile.id} href={tile.href} icon={tile.icon} label={tr(tile.labelKey)} />)}
          </div>
        )}
      </div>
    </Screen>
  );
}
