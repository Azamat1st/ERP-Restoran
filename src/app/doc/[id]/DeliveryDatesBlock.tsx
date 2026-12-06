import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import { localDateIn } from '@/domain/platform/businessDay';
import type { Ctx, Locale } from '@/domain/platform/types';
import { getDeliveryDates } from '@/domain/purchasing';
import { formatDate, formatDateTime } from '@/i18n/format';
import { Tag } from '@/ui/kit/Tag';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { ShiftDeliveryControl } from './ShiftDeliveryControl';

/**
 * Блок «Сроки» карточки заказа поставщику (R26, R27): «Обещано: …», «Просрочено», история переносов и «Перенести срок».
 * Кто видит и кому кнопка — решает домен (`getDeliveryDates`): приёмщик видит даты без кнопки, слепоту они не нарушают.
 */
export async function DeliveryDatesBlock({ ctx, doc }: { ctx: Ctx; doc: DocumentView }) {
  if (doc.type !== 'purchase' || doc.kind !== 'supplier_order') return null;
  const r = await getDeliveryDates(ctx, { documentId: doc.id });
  if (r.ok && !r.data) return null;
  const [t, tr, tAll, locale, settings] = await Promise.all([getTranslations('purchasing.ui.dates'), getTranslations('purchasing.delay.reason'),
    getTranslations(), getLocale() as Promise<Locale>, getSettings()]);
  // Сбой чтения не прячет блок: заказ поставщику без «Сроков» выглядел бы как заказ без обещанной даты.
  if (!r.ok) {
    return (
      <section className="mt-5 space-y-3" data-testid="delivery-dates">
        <h2 className="text-h2">{t('title')}</h2>
        <p role="alert" className={`rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>{tAll(r.error.messageKey)}</p>
      </section>
    );
  }
  const dates = r.data!;
  return (
    <section className="mt-5 space-y-3" data-testid="delivery-dates">
      <h2 className="text-h2">{t('title')}</h2>
      <p className="flex flex-wrap items-center gap-2 text-body">
        <span>{t('promised', { date: formatDate(dates.promisedDate) })}</span>
        {dates.overdue && <Tag tone="bad">{t('overdue')}</Tag>}
      </p>
      {dates.delays.length > 0 && (
        <ol className="divide-y divide-line-divider rounded-card border border-line bg-white" aria-label={t('history')}>
          {dates.delays.map((d) => (
            <li key={d.at} className="px-4 py-3 text-body">
              <span className="font-medium">{d.toDate ? t('moved', { from: formatDate(d.fromDate), to: formatDate(d.toDate) })
                : t('movedUnknown', { from: formatDate(d.fromDate) })}</span>
              {` — ${tr(d.reasonCode)}`}{d.reasonText ? `: ${d.reasonText}` : ''}
              <span className="block text-ink-muted">{d.authorName} · {formatDateTime(d.at, { locale, timeZone: settings.timezone })}</span>
            </li>
          ))}
        </ol>
      )}
      {dates.canShift && <ShiftDeliveryControl documentId={doc.id} today={localDateIn(ctx.now, settings.timezone)} overdue={dates.overdue} />}
    </section>
  );
}
