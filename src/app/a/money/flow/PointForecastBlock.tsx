import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { FORECAST_DAYS, getPointForecast, type ForecastDays } from '@/domain/money/founders';
import type { Ctx, Id } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

const PILL = 'inline-flex min-h-tap items-center rounded-pill bg-white px-4 text-small font-semibold text-ink aria-[current=true]:bg-black aria-[current=true]:text-white';

/** Прогноз денег точки на 7 / 14 / 30 дней (R50): деньги точки сейчас и её плановые платежи, без будущей выручки; дата нехватки и платёж. */
export async function PointForecastBlock({ ctx, locationId, days }: { ctx: Ctx; locationId: Id; days: ForecastDays }) {
  const [t, settings, forecast] = await Promise.all([getTranslations('founders.ui.forecast'), getSettings(), getPointForecast(ctx, { locationId, days })]);
  if (!forecast.ok) return null;
  const f = forecast.data;
  const money = (v: number) => formatMoney(v, { locale: ctx.actor.locale, symbol: settings.currencySymbol });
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
          <Link key={n} href={`/a/money/flow?tab=planned&location=${locationId}&days=${n}`} aria-current={n === f.days ? 'true' : undefined} className={PILL}>{t('days', { days: n })}</Link>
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
