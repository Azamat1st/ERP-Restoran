import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getWhereMoney } from '@/domain/money';
import { getFounderOverview } from '@/domain/money/founders';
import { getPaymentCalendar } from '@/domain/payables';
import type { Ctx, Id, Locale } from '@/domain/platform/types';
import { getFoundersDashboard } from '@/domain/reports';
import { ListCard } from '@/ui/kit/ListCard';
import { dayMonth, moneyFormatter } from './format';
import { RevenueChart } from './RevenueChart';

const H2 = 'text-h2 font-semibold';
const LINK = 'text-body font-semibold underline';

/**
 * Блоки учредителя на `/a/indicators` (M-89, M-90): точки за вчера, выручка за 30 дней с планом, план-факт, платёжный календарь,
 * выплаты, «Где деньги». Каждый блок читает своего владельца; роль без денег получает FORBIDDEN и не видит ни одного блока.
 */
export async function FoundersIndicators({ ctx, legalEntityId, locationId }: { ctx: Ctx; legalEntityId: Id | null; locationId: Id | null }) {
  const [dash, calendar, overview, where] = await Promise.all([
    getFoundersDashboard(ctx, { legalEntityId, locationId }), getPaymentCalendar(ctx), getFounderOverview(ctx), getWhereMoney(ctx)]);
  if (!dash.ok) return null;
  const [t, tPlace, settings, localeRaw] = await Promise.all([getTranslations('foundersBoard.ind'), getTranslations('money.refs.placeKind'), getSettings(), getLocale()]);
  const money = moneyFormatter(localeRaw as Locale, settings.currencySymbol);
  const d = dash.data;
  const pct = (fact: number, plan: number | null) => (plan && plan > 0 ? Math.round((fact / plan) * 1000) / 10 : null);
  return (
    <div className="flex flex-col gap-6" data-testid="founders-indicators">
      <section className="flex flex-col gap-2" aria-labelledby="ind-points">
        <h2 id="ind-points" className={H2}>{t('points')} <span className="text-small font-normal text-ink-muted">{t('pointsDate', { date: dayMonth(d.date) })}</span></h2>
        <ul className="flex flex-col gap-2">
          {d.points.map((p) => (
            <li key={p.locationId}>
              <ListCard title={p.name} value={money(p.revenue)} href={`/a/money/daily?period_from=${d.date}&period_to=${d.date}&location=${p.locationId}`}
                meta={<>{p.reportStatus === null ? t('noReport') : p.reportStatus === 'submitted' ? t('submitted') : t('notSubmitted')} · {p.plan === null ? t('noPlan') : t('planOf', { amount: money(p.plan) })}</>} />
            </li>))}
        </ul>
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="ind-chart">
        <h2 id="ind-chart" className={H2}>{t('chart')}</h2>
        <RevenueChart days={d.daily} money={money} />
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="ind-pf" data-testid="plan-fact">
        <h2 id="ind-pf" className={H2}>{t('planFact', { month: d.planFact.month })}</h2>
        {d.planFact.rows.length === 0 ? <p className="text-body text-ink-muted">{t('planFactEmpty')}</p> : (
          <ul className="flex flex-col gap-2">
            {[...d.planFact.rows, { locationId: 'total', name: t('total'), plan: d.planFact.plan, fact: d.planFact.fact }].map((r) => {
              const done = pct(r.fact, r.plan);
              return <li key={r.locationId}><ListCard title={r.name} value={money(r.fact)}
                meta={r.plan === null ? t('noPlan') : `${t('plan')} ${money(r.plan)}${done === null ? '' : ` · ${t('done', { pct: done })}`}`} /></li>;
            })}
          </ul>)}
      </section>
      {calendar.ok && (
        <section className="flex flex-col gap-2" aria-labelledby="ind-cal" data-testid="payment-calendar">
          <h2 id="ind-cal" className={H2}>{t('calendar')}</h2>
          {calendar.data.overdue.length > 0 && <p className="text-body font-semibold text-red-text">{t('calendarOverdue', { count: calendar.data.overdue.length, amount: money(calendar.data.overdueTotal) })}</p>}
          <p className="text-body">{calendar.data.total > 0 ? t('calendarTotal', { amount: money(calendar.data.total) }) : t('calendarEmpty')}</p>
          <Link href="/a/money/requests" className={LINK}>{t('calendarOpen')}</Link>
        </section>)}
      {overview.ok && (
        <section className="flex flex-col gap-2" aria-labelledby="ind-pay" data-testid="founder-payouts">
          <h2 id="ind-pay" className={H2}>{t('payouts')}</h2>
          <p className="text-body">{t('payoutsYtd', { amount: money(overview.data.ytd) })}</p>
          <p className="text-body">{t('payoutsTakeable', { amount: money(overview.data.takeable.canTake) })}</p>
          <Link href="/a/money/flow?tab=founders" className={LINK}>{t('payoutsOpen')}</Link>
        </section>)}
      {where.ok && (
        <section className="flex flex-col gap-2" aria-labelledby="ind-where" data-testid="where-money">
          <h2 id="ind-where" className={H2}>{t('where')}</h2>
          <p className="text-body font-semibold">{t('whereTotal', { amount: money(where.data.total) })}</p>
          <ul className="flex flex-col gap-2">
            {where.data.groups.filter((g) => g.total !== 0 || g.places.length > 0).map((g) => <li key={g.kind}><ListCard title={tPlace(g.kind)} value={money(g.total)} meta={String(g.places.length)} /></li>)}
          </ul>
          <Link href="/a/money/flow?tab=where" className={LINK}>{t('whereOpen')}</Link>
        </section>)}
    </div>
  );
}
