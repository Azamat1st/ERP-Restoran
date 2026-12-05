import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/domain/platform/types';
import type { DashboardTiles } from '@/domain/reports/dashboardTypes';
import { formatMoney } from '@/i18n/format';
import { journalPeriodHref, type PanelFilters, periodOf, reportHref } from './links';

type Tile = { id: string; label: string; value: string; sub?: string; href: string };

/**
 * Плитки панели по §12; у каждой — ссылка на отфильтрованный отчёт или экран, число считается тем же условием, что строки отчёта.
 * `only` — подмножество (на «Обзоре сети» их не больше четырёх), без него — все, как на «Все показатели».
 */
export function Tiles({ tiles: x, f, timeZone, currencySymbol, only }: { tiles: DashboardTiles; f: PanelFilters; timeZone: string; currencySymbol: string;
  only?: readonly string[] }) {
  const t = useTranslations('dashboard.tile');
  const locale = useLocale() as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: currencySymbol });
  const p = periodOf(f);
  const loc = { location: f.locationId };
  const alertsQ = (extra: Record<string, string>) => `/a/alerts?${new URLSearchParams({ ...extra, ...(f.locationId ? { location: f.locationId } : {}) })}`;
  const items: Tile[] = [
    { id: 'received', label: t('received'), value: money(x.receivedValue), sub: t('receiptsCount', { count: x.receiptsCount }), href: reportHref('receipts', { ...p, ...loc }) },
    { id: 'discrepancies', label: t('discrepancies'), value: t('minus', { value: money(x.shortageValue) }), sub: t('plus', { value: money(x.surplusValue) }),
      href: reportHref('pluses_minuses', { ...p, ...loc, product: f.productId }) },
    { id: 'priceGrowth', label: t('priceGrowth'), value: String(x.priceGrowthCount), sub: x.priceGrowthMaxPct === null ? undefined : t('maxPct', { pct: x.priceGrowthMaxPct }),
      href: alertsQ({ status: 'all', type: 'price_growth', from: f.from, to: f.to }) },
    { id: 'openAlerts', label: t('openAlerts'), value: String(x.openAlerts), sub: x.oldestOpenMinutes === null ? undefined : t('oldest', { minutes: x.oldestOpenMinutes }),
      href: alertsQ({}) },
    { id: 'inTransit', label: t('inTransit'), value: String(x.inTransit), sub: t('overdue', { count: x.overdue }), href: reportHref('transfers', { status: 'in_transit', ...loc }) },
    { id: 'writtenOff', label: t('writtenOff'), value: money(x.writtenOffValue), href: reportHref('write_offs_returns', { ...p, ...loc, product: f.productId, kind: 'write_off' }) },
    { id: 'withoutTask', label: t('withoutTask'), value: String(x.withoutTask), href: reportHref('purchases', { ...p, ...loc, flag: 'withoutTask' }) },
    { id: 'withoutReceipt', label: t('withoutReceipt'), value: String(x.withoutReceipt), href: reportHref('purchases', { ...p, ...loc, flag: 'noReceipt' }) },
    { id: 'photoFlagged', label: t('photoFlagged'), value: String(x.photoFlagged), href: reportHref('purchases', { ...p, ...loc, flag: 'photoNotCamera' }) },
    { id: 'unsigned', label: t('unsigned'), value: String(x.unsignedShipments), href: reportHref('transfers', { ...p, ...loc, unsigned: true }) },
    { id: 'byAdmin', label: t('byAdmin'), value: String(x.byAdmin), href: journalPeriodHref(f, timeZone, { flag: 'byAdmin' }) },
  ];
  const shown = only ? only.flatMap((id) => items.filter((i) => i.id === id)) : items;
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {shown.map((i) => (
        <li key={i.id}>
          <Link href={i.href} data-testid={`tile-${i.id}`} className="flex h-full min-h-24 flex-col gap-1 rounded-card bg-white p-4 text-ink">
            <span className="text-small text-ink-muted">{i.label}</span>
            <span className="break-words text-h2 font-semibold tabular-nums">{i.value}</span>
            {i.sub && <span className="text-small text-ink-muted">{i.sub}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
