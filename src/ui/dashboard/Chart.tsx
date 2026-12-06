import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/domain/platform/types';
import type { DashboardDay } from '@/domain/reports/dashboardTypes';
import { formatDate, formatMoney } from '@/i18n/format';
import { BarChart } from '@/ui/kit/BarChart';

const DAY_MONTH = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;

/** «Принято по дням · 30 дней»: столбцы — принято; подпись столбца — принято и минус за день (валюта — символ из настроек). */
export function DailyChart({ days, currencySymbol }: { days: DashboardDay[]; currencySymbol: string }) {
  const t = useTranslations('dashboard.chart');
  const locale = useLocale() as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: currencySymbol });
  const first = days[0]?.date ?? '';
  const last = days.at(-1)?.date ?? '';
  const bars = days.map((d, i) => ({ label: DAY_MONTH(d.date), value: d.receivedValue,
    display: `${money(d.receivedValue)} · ${t('minusShort')} ${money(d.shortageValue)}`, kind: i === days.length - 1 ? ('now' as const) : ('past' as const) }));
  return (
    <div data-testid="daily-chart" className="rounded-card bg-white p-4">
      <BarChart bars={bars} summary={t('label', { from: formatDate(first), to: formatDate(last) })} />
    </div>
  );
}
