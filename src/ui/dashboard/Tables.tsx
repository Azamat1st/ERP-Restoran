import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/domain/platform/types';
import type { DashboardLocationRow, DashboardProductRow } from '@/domain/reports/dashboardTypes';
import { formatMoney, formatQty } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

const useMoney = (symbol: string) => { const locale = useLocale() as Locale; return (v: number | null) => (v === null ? '' : formatMoney(v, { locale, symbol })); };

/** «Точки за период»: карточка на точку; «просрочено» или минус вне допуска — красная метка. На телефоне нет прокрутки вбок. */
export function LocationsTable({ rows, currencySymbol }: { rows: DashboardLocationRow[]; currencySymbol: string }) {
  const t = useTranslations('dashboard');
  const money = useMoney(currencySymbol);
  if (rows.length === 0) return <p className="text-body text-ink-muted">{t('empty')}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.locationId} data-red={r.red ? '1' : undefined}>
          <ListCard title={r.name} value={money(r.receivedValue)} tag={r.red ? <Tag tone="bad">{t('locations.overdue')}: {r.overdue}</Tag> : undefined}
            meta={[`${t('locations.shipped')} ${money(r.shippedValue)}`, `${t('locations.minus')} ${money(r.shortageValue)}`, `${t('locations.plus')} ${money(r.surplusValue)}`,
              `${t('locations.writtenOff')} ${money(r.writtenOffValue)}`, `${t('locations.openAlerts')} ${r.openAlerts}`].join(' · ')} />
        </li>
      ))}
    </ul>
  );
}

/** «Товары за период» — 10 с наибольшим минусом; нажатие ставит фильтр «Товар». */
export function ProductsTable({ rows, currencySymbol, hrefFor }: { rows: DashboardProductRow[]; currencySymbol: string; hrefFor: (id: string) => string }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const money = useMoney(currencySymbol);
  const qty = (v: number | null, unit: string | null) => (v === null ? '' : `${formatQty(v, locale)}${unit ? ` ${t(`common.unit.${unit}`)}` : ''}`);
  if (rows.length === 0) return <p className="text-body text-ink-muted">{t('dashboard.empty')}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.productId}>
          <ListCard href={hrefFor(r.productId)} title={<span aria-label={t('dashboard.products.pick', { name: r.name })}>{r.name}</span>} value={money(r.receivedValue)}
            meta={[`${t('dashboard.products.received')} ${qty(r.receivedQty, r.unit)}`, `${t('dashboard.products.minus')} ${qty(r.shortageQty, r.unit)} · ${money(r.shortageValue)}`,
              r.surplusValue === null ? '' : `${t('dashboard.products.plus')} ${money(r.surplusValue)}`,
              r.priceGrowthMaxPct === null ? '' : `${t('dashboard.products.priceGrowth')} ${formatQty(r.priceGrowthMaxPct, locale)} %`,
              r.lastPrice === null ? '' : `${t('dashboard.products.lastPrice')} ${money(r.lastPrice)}`].filter(Boolean).join(' · ')} />
        </li>
      ))}
    </ul>
  );
}
