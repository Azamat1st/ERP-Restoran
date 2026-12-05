import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/domain/platform/types';
import type { DashboardTiles } from '@/domain/reports/dashboardTypes';
import { formatMoney } from '@/i18n/format';
import { journalPeriodHref, type PanelFilters, periodOf, reportHref } from './links';

type Tile = { id: string; label: string; value: string; sub?: string; href: string };

/** Плитки ровно по §12; у каждой — ссылка на отфильтрованный отчёт или экран. */
export function Tiles({ tiles: x, f, timeZone, currencySymbol }: { tiles: DashboardTiles; f: PanelFilters; timeZone: string; currencySymbol: string }) {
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
  return (
    <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
      {items.map((i) => (
        <li key={i.id}>
          <Link href={i.href} data-testid={`tile-${i.id}`} className="block h-full min-h-12 rounded-xl border border-gray-200 bg-white p-3">
            <span className="block text-base text-gray-600">{i.label}</span>
            <span className="block break-words text-xl font-semibold">{i.value}</span>
            {i.sub && <span className="block text-base text-gray-700">{i.sub}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
