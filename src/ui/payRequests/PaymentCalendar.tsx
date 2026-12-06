import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { PaymentCalendar as Calendar } from '@/domain/payables';
import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

/** Платёжный календарь на 14 дней (M-52): просроченные сверху красным, дальше дни по сроку с суммой дня. */
export async function PaymentCalendar({ calendar }: { calendar: Calendar }) {
  const [t, locale, settings] = await Promise.all([getTranslations('payRequests'), getLocale() as Promise<Locale>, getSettings()]);
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const row = (r: Calendar['overdue'][number]) => (
    <ListCard key={r.id} title={`${r.number} · ${r.payeeName}`} meta={`${r.legalEntityName} · ${r.purpose}`} value={money(r.amount)}
      tag={r.overdue ? <Tag tone="bad">{t('overdue')}</Tag> : <Tag tone="transit">{t(`status.${r.status}`)}</Tag>} />
  );
  return (
    <div className="flex flex-col gap-4" data-testid="payment-calendar">
      <p className="text-small text-ink-muted">{t('calendarTotal', { amount: money(calendar.total) })}</p>
      {calendar.overdue.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="calendar-overdue">
          <h2 className="text-h2 text-red-text">{t('overdueTitle', { amount: money(calendar.overdueTotal) })}</h2>
          {calendar.overdue.map(row)}
        </section>
      )}
      {calendar.days.filter((d) => d.items.length > 0).map((d) => (
        <section key={d.date} className="flex flex-col gap-2" data-testid={`calendar-day-${d.date}`}>
          <h2 className="text-h2">{d.date} · {money(d.total)}</h2>
          {d.items.map(row)}
        </section>
      ))}
      {calendar.overdue.length === 0 && calendar.days.every((d) => d.items.length === 0) && <p className="text-small text-ink-muted">{t('calendarEmpty')}</p>}
    </div>
  );
}
