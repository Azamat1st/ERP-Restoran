import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listSettleCandidates, listPlannedPayments, type PlannedPaymentRow } from '@/domain/money/founders';
import { listRequestEntities } from '@/domain/payables';
import type { Ctx } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Tag } from '@/ui/kit/Tag';
import { PlannedButtons, type SettleOption } from './PlannedButtons';
import { PlannedForm } from './PlannedForm';

/** Вкладка «Плановые платежи» (M-66): форма, открытые записи с гашением и отменой, погашенные в окне календаря. */
export async function PlannedTab({ ctx }: { ctx: Ctx }) {
  const [t, settings, planned, entities] = await Promise.all([getTranslations('founders.ui'), getSettings(), listPlannedPayments(ctx), listRequestEntities(ctx)]);
  if (!planned.ok) return <NoAccess />;
  const money = (v: number) => formatMoney(v, { locale: ctx.actor.locale, symbol: settings.currencySymbol });
  const candidates = new Map(await Promise.all(planned.data.open.map(async (r): Promise<[string, SettleOption[]]> => {
    const list = await listSettleCandidates(ctx, r.id);
    return [r.id, list.ok ? list.data.map((l) => ({ value: l.id, label: `${l.date} · ${money(l.amount)} · ${l.counterparty ?? l.purpose ?? ''}`, amountText: money(l.amount), differs: l.amount !== r.amount })) : []];
  })));
  const row = (r: PlannedPaymentRow) => (
    <div key={r.id} data-testid={`planned-${r.title}`} data-status={r.status}>
      <ListCard title={r.title} meta={`${r.dueDate} · ${r.legalEntity} · ${t(`direction.${r.direction}`)}`} value={money(r.amount)}
        tag={r.overdue ? <Tag tone="bad">{t('overdue')}</Tag> : <Tag tone={r.status === 'settled' ? 'ok' : 'transit'}>{t(`plannedStatus.${r.status}`)}</Tag>} />
      {r.status === 'open' && <PlannedButtons id={r.id} title={r.title} plannedText={money(r.amount)} candidates={candidates.get(r.id) ?? []} />}
    </div>
  );
  return (
    <div className="flex flex-col gap-4" data-testid="planned-tab">
      <PlannedForm entities={entities.ok ? entities.data.map((e) => ({ value: e.id, label: e.name })) : []} currencySymbol={settings.currencySymbol} />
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
    </div>
  );
}
