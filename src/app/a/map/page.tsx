import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { getProjectsMap, type ProjectTile } from '@/domain/reports';
import { formatDate, formatMoney } from '@/i18n/format';
import { ProjectTile as ProjectTileButton } from '@/ui/dashboard/ProjectTile';
import { adminCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { TONE_CLASSES } from '@/ui/kit/tone';

/** «Карта проектов» (U-19, M-91): плитки всех точек с цифрами за вчера; нажатие — вход в пространство точки. Только учредитель. */
export default async function ProjectsMapPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, locale, settings, map] = await Promise.all([getTranslations('overview.map'), getLocale() as Promise<Locale>, getSettings(), getProjectsMap(ctx)]);
  if (!map.ok) return <Screen><p role="alert" className={`rounded-card border p-4 text-body ${TONE_CLASSES.bad}`}>{map.error.code}</p></Screen>;
  const money = (v: number | null) => (v === null ? '' : formatMoney(v, { locale, symbol: settings.currencySymbol }));
  const figure = (tile: ProjectTile) => {
    const g = tile.goods;
    return tile.type === 'warehouse' || tile.type === 'cex' ? String(g.shippedCount) : money(g.receivedValue);
  };
  const meta = (tile: ProjectTile) => {
    const g = tile.goods;
    const stock = tile.type === 'warehouse' || tile.type === 'cex';
    const parts = [t(`type.${tile.type}`), stock ? t('shipped', { count: g.shippedCount }) : t('received', { count: g.receivedCount }),
      t('awaiting', { count: g.awaiting }), ...(tile.money ? [t('revenue', { value: money(tile.money.revenue) })] : []), ...(stock ? [t('receivedCount', { count: g.receivedCount })] : g.shortageValue ? [t('shortage', { value: money(g.shortageValue) })] : [])];
    return parts.join(' · ');
  };
  return (
    <Screen>
      {map.data.tiles.length === 0 ? <EmptyState titleKey="overview.map.empty" /> : (
        <div className="flex flex-col gap-3">
          <p className="text-small text-ink-muted" data-testid="map-date">{t('yesterday', { date: formatDate(map.data.date) })}</p>
          <ListCard title={t('mainCash')} meta={t('mainCashHint')} value={money(map.data.mainCash)} href="/a/money/flow?tab=where" />
          <ul className="grid gap-2 lg:grid-cols-2">
            {map.data.tiles.map((tile) => (
              <li key={tile.locationId}>
                <ProjectTileButton value={tile.locationId} title={tile.name} meta={meta(tile)} figure={figure(tile)}
                  tag={tile.goods.red ? <Tag tone="bad">{t('attention', { overdue: tile.goods.overdue })}</Tag> : tile.goods.openAlerts > 0 ? <Tag tone="warn">{t('alerts', { count: tile.goods.openAlerts })}</Tag> : undefined} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Screen>
  );
}
