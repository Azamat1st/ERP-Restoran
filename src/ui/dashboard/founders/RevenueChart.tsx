import { useTranslations } from 'next-intl';
import type { DayRevenue } from '@/domain/reports';
import { formatDate } from '@/i18n/format';
import { dayMonth } from './format';

const WIDTH = 300;
const HEIGHT = 120;
const GAP = 1.5;

type Props = { days: readonly DayRevenue[]; money: (kopecks: number) => string };

/** Путь линии плана: дни без плана рвут линию, а не тянут её к нулю. */
function planPath(days: readonly DayRevenue[], step: number, y: (v: number) => number): string {
  return days.map((d, i) => (d.plan === null ? '' : `${i > 0 && days[i - 1].plan !== null ? 'L' : 'M'}${(i * step + step / 2).toFixed(1)} ${y(d.plan).toFixed(1)}`)).join(' ').trim();
}

/**
 * Выручка по дням за 30 дней: столбцы — факт, ломаная — план дня; ось от нуля. SVG без зависимостей; для диктора — подпись и скрытая таблица
 * «день · выручка · план». Нет плана ни в один день — линии нет и подпись это говорит (не нулевая линия).
 */
export function RevenueChart({ days, money }: Props) {
  const t = useTranslations('foundersBoard.ind');
  const top = Math.max(1, ...days.map((d) => Math.max(d.revenue, d.plan ?? 0)));
  const step = WIDTH / Math.max(1, days.length);
  const y = (v: number) => HEIGHT - Math.max(1, (Math.max(0, v) / top) * HEIGHT);
  const hasPlan = days.some((d) => d.plan !== null);
  const first = days[0]?.date ?? '';
  const last = days.at(-1)?.date ?? '';
  return (
    <figure data-testid="revenue-chart" className="flex flex-col gap-2 rounded-card bg-white p-4">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={t('chartLabel', { from: formatDate(first), to: formatDate(last) })} className="h-40 w-full" preserveAspectRatio="none">
        <line x1="0" x2={WIDTH} y1={HEIGHT} y2={HEIGHT} className="stroke-line-divider" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {days.map((d, i) => (
          <rect key={d.date} x={i * step + GAP / 2} width={step - GAP} y={y(d.revenue)} height={HEIGHT - y(d.revenue)} rx="1.5"
            className={i === days.length - 1 ? 'fill-black' : 'fill-green'} />
        ))}
        {hasPlan && <path d={planPath(days, step, y)} fill="none" className="stroke-red-text" strokeWidth="2" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="flex justify-between text-small text-ink-muted" aria-hidden="true">
        <span>{dayMonth(first)}</span><span>{t('chartMax', { amount: money(top) })}</span><span>{dayMonth(last)}</span>
      </div>
      <figcaption className="text-small text-ink-muted">{hasPlan ? t('chartLabel', { from: formatDate(first), to: formatDate(last) }) : t('chartPlanNone')}</figcaption>
      <table className="sr-only">
        <caption>{t('chart')}</caption>
        <thead><tr><th scope="col">{t('chart')}</th><th scope="col">{t('fact')}</th><th scope="col">{t('plan')}</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.date}><th scope="row">{d.date}</th><td>{money(d.revenue)}</td><td>{d.plan === null ? t('noPlan') : money(d.plan)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
