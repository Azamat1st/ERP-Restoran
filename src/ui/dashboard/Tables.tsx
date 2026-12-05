import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { Locale } from '@/domain/platform/types';
import type { DashboardLocationRow, DashboardProductRow } from '@/domain/reports/dashboardTypes';
import { formatMoney, formatQty } from '@/i18n/format';
import { TONE_CLASSES } from '@/ui/kit/tone';

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="max-w-full overflow-x-auto rounded-xl border border-gray-200">
      <table className="w-full text-left text-base">
        <thead className="bg-gray-50"><tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const useMoney = (symbol: string) => { const locale = useLocale() as Locale; return (v: number | null) => (v === null ? '' : formatMoney(v, { locale, symbol })); };

/** «Точки за период»: красная строка — минус вне допуска или просрочка приёмки. */
export function LocationsTable({ rows, currencySymbol }: { rows: DashboardLocationRow[]; currencySymbol: string }) {
  const t = useTranslations('dashboard');
  const money = useMoney(currencySymbol);
  if (rows.length === 0) return <p className="text-base text-gray-600">{t('empty')}</p>;
  return (
    <Table head={['location', 'received', 'shipped', 'minus', 'plus', 'writtenOff', 'overdue', 'openAlerts'].map((k) => t(`locations.${k}`))}>
      {rows.map((r) => (
        <tr key={r.locationId} data-red={r.red ? '1' : undefined} className={`border-t border-gray-200 ${r.red ? TONE_CLASSES.bad : ''}`}>
          <td className="px-3 py-2">{r.name}</td><td className="px-3 py-2">{money(r.receivedValue)}</td><td className="px-3 py-2">{money(r.shippedValue)}</td>
          <td className="px-3 py-2">{money(r.shortageValue)}</td><td className="px-3 py-2">{money(r.surplusValue)}</td>
          <td className="px-3 py-2">{money(r.writtenOffValue)}</td><td className="px-3 py-2">{r.overdue}</td><td className="px-3 py-2">{r.openAlerts}</td>
        </tr>
      ))}
    </Table>
  );
}

/** «Товары за период» — 10 с наибольшим минусом; нажатие ставит фильтр «Товар». */
export function ProductsTable({ rows, currencySymbol, hrefFor }: { rows: DashboardProductRow[]; currencySymbol: string; hrefFor: (id: string) => string }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const money = useMoney(currencySymbol);
  const qty = (v: number | null, unit: string | null) => (v === null ? '' : `${formatQty(v, locale)}${unit ? ` ${t(`common.unit.${unit}`)}` : ''}`);
  if (rows.length === 0) return <p className="text-base text-gray-600">{t('dashboard.empty')}</p>;
  return (
    <Table head={['product', 'received', 'minus', 'plus', 'priceGrowth', 'lastPrice'].map((k) => t(`dashboard.products.${k}`))}>
      {rows.map((r) => (
        <tr key={r.productId} className="border-t border-gray-200">
          <td className="px-3 py-2"><Link href={hrefFor(r.productId)} aria-label={t('dashboard.products.pick', { name: r.name })} className="underline">{r.name}</Link></td>
          <td className="px-3 py-2">{qty(r.receivedQty, r.unit)} · {money(r.receivedValue)}</td>
          <td className="px-3 py-2">{qty(r.shortageQty, r.unit)} · {money(r.shortageValue)}</td>
          <td className="px-3 py-2">{money(r.surplusValue)}</td>
          <td className="px-3 py-2">{r.priceGrowthMaxPct === null ? '' : `${formatQty(r.priceGrowthMaxPct, locale)} %`}</td>
          <td className="px-3 py-2">{money(r.lastPrice)}</td>
        </tr>
      ))}
    </Table>
  );
}
