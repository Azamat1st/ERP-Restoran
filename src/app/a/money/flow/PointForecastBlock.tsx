import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { FORECAST_DAYS, type PointForecast } from '@/domain/money/founders';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { PillLink } from '@/ui/kit/PillLink';
import { Tag } from '@/ui/kit/Tag';

/** Переводчик `founders.ui.forecast` и формат денег — снаружи: вид прогноза рисуется без запросов. */
export type ForecastText = (key: string, values?: Record<string, string | number>) => string;

/** Прогноз денег точки на 7 / 14 / 30 дней (R50): деньги точки сейчас и её плановые платежи, без будущей выручки; дата нехватки и платёж.
 * Прогноз получает вкладка: тот же нужен блоку «Общесетевые» под ним. */
export async function PointForecastBlock({ ctx, locationId, forecast }: { ctx: Ctx; locationId: Id; forecast: Result<PointForecast> }) {
  const [t, settings] = await Promise.all([getTranslations('founders.ui.forecast'), getSettings()]);
  const money = (v: number) => formatMoney(v, { locale: ctx.actor.locale, symbol: settings.currencySymbol });
  return <ForecastView forecast={forecast} locationId={locationId} t={t as ForecastText} money={money} />;
}

/** Прогноз не получен — понятная строка статуса, а не пустота. */
export function ForecastView({ forecast, locationId, t, money }: { forecast: Result<PointForecast>; locationId: Id; t: ForecastText; money: (v: number) => string }) {
  if (!forecast.ok) return <p role="status" className="rounded-card bg-white p-4 text-body text-ink-muted" data-testid="forecast-unavailable">{t('unavailable')}</p>;
  const f = forecast.data;
  const short = f.shortfall;
  const verdict = !short ? t('enough', { days: f.days })
    : short.title === null ? t('shortNow', { amount: money(short.amount) })
      : t('short', { date: formatDate(short.date), title: short.title, amount: money(short.amount) });
  const eventDays = f.series.filter((d) => d.events.length > 0);
  return (
    <section className="flex flex-col gap-3" data-testid="point-forecast">
      <h2 className="text-h2">{t('title', { days: f.days })}</h2>
      <div className="flex flex-wrap gap-2" data-tour="forecast-days">
        {FORECAST_DAYS.map((n) => (
          <PillLink key={n} href={`/a/money/flow?tab=planned&location=${locationId}&days=${n}`} current={n === f.days}>{t('days', { days: n })}</PillLink>
        ))}
      </div>
      <details className="rounded-card bg-white p-4" data-testid="forecast-start">
        <summary className="text-body font-semibold">{t('now', { amount: money(f.start.total) })}</summary>
        <ul className="mt-2 flex flex-col gap-1 text-small text-ink-muted">
          <li>{t('till')}: {money(f.start.till)}</li>
          <li>{t('encashment')}: {money(f.start.encashment)}</li>
          {f.start.accounts.map((a) => <li key={a.legalEntityId}>{t('account', { name: a.legalEntity })}: {money(a.balance)}</li>)}
        </ul>
      </details>
      <p role="status" className={`text-body font-semibold ${short ? 'text-red' : 'text-ink'}`} data-testid="forecast-verdict">{verdict}</p>
      {eventDays.length === 0 && <p className="text-small text-ink-muted">{t('noEvents')}</p>}
      <div className="flex flex-col gap-2" data-testid="forecast-days-list">
        {eventDays.map((d) => (
          <ListCard key={d.date} title={formatDate(d.date)} value={money(d.balance)}
            meta={d.events.map((e) => `${e.direction === 'in' ? '+' : '−'}${money(e.amount)} ${e.title}`).join(' · ')}
            tag={d.balance < 0 ? <Tag tone="bad">{t('minus')}</Tag> : undefined} />
        ))}
      </div>
      <p className="text-small text-ink-muted">{t('note')}</p>
    </section>
  );
}
