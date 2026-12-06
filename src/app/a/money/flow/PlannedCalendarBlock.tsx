import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listPlannedPayments } from '@/domain/money/founders';
import type { Ctx } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

/** Плановые платежи и поступления рядом с заявками календаря (M-66): открытые на 14 дней и просроченные; календарь заявок не меняется. */
export async function PlannedCalendarBlock({ ctx }: { ctx: Ctx }) {
  const planned = await listPlannedPayments(ctx);
  if (!planned.ok || planned.data.open.length === 0) return null;
  const [t, settings] = await Promise.all([getTranslations('founders.ui'), getSettings()]);
  const money = (v: number) => formatMoney(v, { locale: ctx.actor.locale, symbol: settings.currencySymbol });
  return (
    <section className="flex flex-col gap-2" data-testid="calendar-planned">
      <h2 className="text-h2">{t('calendarPlanned')}</h2>
      {planned.data.open.map((r) => (
        <ListCard key={r.id} title={r.title} meta={`${formatDate(r.dueDate)} · ${r.location ?? t('wholeNetwork')} · ${r.legalEntity} · ${t(`direction.${r.direction}`)}`} value={`${r.direction === 'in' ? '+' : '−'}${money(r.amount)}`}
          tag={r.overdue ? <Tag tone="bad">{t('overdue')}</Tag> : <Tag tone="transit">{t('plannedTag')}</Tag>} />
      ))}
    </section>
  );
}
