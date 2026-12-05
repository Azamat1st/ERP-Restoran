import { useTranslations } from 'next-intl';
import type { DashboardDay } from '@/domain/reports/dashboardTypes';

const W = 600;
const H = 180;
const PAD = 4;

/** «Принято по дням · 30 дней»: столбцы «принято», линия «минус» (валюта — символ из настроек) — свой SVG, без библиотек. */
export function DailyChart({ days, currencySymbol }: { days: DashboardDay[]; currencySymbol: string }) {
  const t = useTranslations();
  const max = Math.max(1, ...days.flatMap((d) => [d.receivedValue, d.shortageValue]));
  const step = (W - PAD * 2) / Math.max(days.length, 1);
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  const line = days.map((d, i) => `${PAD + step * i + step / 2},${y(d.shortageValue)}`).join(' ');
  const first = days[0]?.date ?? '';
  const last = days.at(-1)?.date ?? '';
  return (
    <figure className="space-y-2">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('dashboard.chart.label', { from: first, to: last })} className="h-44 w-full"
        preserveAspectRatio="none" data-testid="daily-chart">
        {days.map((d, i) => (
          <rect key={d.date} x={PAD + step * i + step * 0.15} y={y(d.receivedValue)} width={step * 0.7} height={H - PAD - y(d.receivedValue)}
            className="fill-gray-400"><title>{`${d.date}: ${d.receivedValue}`}</title></rect>
        ))}
        <polyline points={line} fill="none" strokeWidth="2" className="stroke-red-600" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="flex flex-wrap justify-between gap-2 text-base text-gray-700">
        <span>{first}</span>
        <span><span className="mr-1 inline-block size-3 bg-gray-400" />{t('dashboard.chart.received', { currency: currencySymbol })}
          <span className="ml-3 mr-1 inline-block h-0.5 w-4 bg-red-600 align-middle" />{t('dashboard.chart.minus', { currency: currencySymbol })}</span>
        <span>{last}</span>
      </figcaption>
    </figure>
  );
}
