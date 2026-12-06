import { getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { FORECAST_DAYS, getPointForecast, listSettleCandidates, listPlannedPayments, type ForecastDays, type PlannedBlock, type PlannedPaymentRow } from '@/domain/money/founders';
import { listRequestEntities } from '@/domain/payables';
import type { Ctx } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Tag } from '@/ui/kit/Tag';
import { PlannedButtons, type SettleOption } from './PlannedButtons';
import { PlannedForm } from './PlannedForm';
import { PlannedLocationFilter } from './PlannedLocationFilter';
import { PointForecastBlock } from './PointForecastBlock';

const DEFAULT_FORECAST_DAYS: ForecastDays = 14;

/** Вкладка «Плановые платежи» (M-66, R49, R50): форма, фильтр точки, открытые записи с гашением и отменой, погашенные в окне календаря.
 * С выбранной точкой — «Платежи точки», прогноз денег точки и под ним «Общесетевые» на тот же горизонт (7 / 14 / 30, `forecast.network`). */
export async function PlannedTab({ ctx, location, days }: { ctx: Ctx; location: string | null; days: string | null }) {
  const [t, settings, entities, locs] = await Promise.all([getTranslations('founders.ui'), getSettings(), listRequestEntities(ctx), listLocations(ctx, { activeOnly: true })]);
  const points = locs.ok ? locs.data.map((l) => ({ value: l.id, label: l.name })) : [];
  const chosen = location && points.some((p) => p.value === location) ? location : null;
  const planned = await listPlannedPayments(ctx, chosen ? { locationId: chosen } : {});
  if (!planned.ok) return <NoAccess />;
  const forecastDays = FORECAST_DAYS.find((d) => String(d) === days) ?? DEFAULT_FORECAST_DAYS;
  const forecast = chosen ? await getPointForecast(ctx, { locationId: chosen, days: forecastDays }) : null;
  const network = forecast?.ok ? forecast.data.network : [];
  const openRows = [...planned.data.open, ...network.filter((n) => !planned.data.open.some((r) => r.id === n.id))];
  const money = (v: number) => formatMoney(v, { locale: ctx.actor.locale, symbol: settings.currencySymbol });
  const candidates = new Map(await Promise.all(openRows.map(async (r): Promise<[string, SettleOption[]]> => {
    const list = await listSettleCandidates(ctx, r.id);
    return [r.id, list.ok ? list.data.map((l) => ({ value: l.id, label: `${formatDate(l.date)} · ${money(l.amount)} · ${l.counterparty ?? l.purpose ?? ''}`, amountText: money(l.amount), differs: l.amount !== r.amount })) : []];
  })));
  const row = (r: PlannedPaymentRow) => (
    <div key={r.id} data-testid={`planned-${r.title}`} data-status={r.status}>
      <ListCard title={r.title} meta={`${formatDate(r.dueDate)} · ${r.location ?? t('wholeNetwork')} · ${r.legalEntity} · ${t(`direction.${r.direction}`)}`} value={money(r.amount)}
        tag={r.overdue ? <Tag tone="bad">{t('overdue')}</Tag> : <Tag tone={r.status === 'settled' ? 'ok' : 'transit'}>{t(`plannedStatus.${r.status}`)}</Tag>} />
      {r.status === 'open' && <PlannedButtons id={r.id} title={r.title} plannedText={money(r.amount)} candidates={candidates.get(r.id) ?? []} />}
    </div>
  );
  const block = (testId: string, title: string, b: PlannedBlock) => (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h2 className="text-h2">{title}</h2>
      <p className="text-small text-ink-muted">{t('blockTotals', { out: money(b.outTotal), in: money(b.inTotal) })}</p>
      {b.open.length === 0 && b.settled.length === 0 && <p className="text-small text-ink-muted">{t('plannedEmpty')}</p>}
      {b.open.map(row)}
      {b.settled.map(row)}
    </section>
  );
  const sumOf = (direction: PlannedPaymentRow['direction']) => network.filter((r) => r.direction === direction).reduce((sum, r) => sum + r.amount, 0);
  return (
    <div className="flex flex-col gap-4" data-testid="planned-tab">
      <PlannedForm entities={entities.ok ? entities.data.map((e) => ({ value: e.id, label: e.name })) : []} points={points} defaultLocationId={chosen ?? ''} currencySymbol={settings.currencySymbol} />
      <PlannedLocationFilter points={points} value={chosen ?? ''} />
      {chosen && planned.data.point && forecast ? (
        <>
          {block('planned-point', t('pointBlock'), planned.data.point)}
          <PointForecastBlock ctx={ctx} locationId={chosen} forecast={forecast} />
          {forecast.ok && (
            <section className="flex flex-col gap-2" data-testid="planned-network">
              <h2 className="text-h2">{t('networkBlockDays', { days: forecastDays })}</h2>
              <p className="text-small text-ink-muted">{t('networkTotals', { days: forecastDays, out: money(sumOf('out')), in: money(sumOf('in')) })}</p>
              {network.length === 0 && <p className="text-small text-ink-muted">{t('plannedEmpty')}</p>}
              {network.map(row)}
            </section>
          )}
        </>
      ) : (
        <>
          <p className="text-small text-ink-muted">{t('plannedTotals', { out: money(planned.data.outTotal), in: money(planned.data.inTotal) })}</p>
          <section className="flex flex-col gap-2" data-testid="planned-open">
            <h2 className="text-h2">{t('plannedOpen')}</h2>
            {planned.data.open.length === 0 && <p className="text-small text-ink-muted">{t('plannedEmpty')}</p>}
            {planned.data.open.map(row)}
          </section>
          {planned.data.settled.length > 0 && (
            <section className="flex flex-col gap-2" data-testid="planned-settled">
              <h2 className="text-h2">{t('plannedSettled')}</h2>
              {planned.data.settled.map(row)}
            </section>
          )}
        </>
      )}
    </div>
  );
}
