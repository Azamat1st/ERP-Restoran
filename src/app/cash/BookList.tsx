import { getLocale, getTranslations } from 'next-intl/server';
import type { BookRow } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import type { Locale, Money } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';

/** Книга места: остаток карточкой и движения списком. Подпись вида — `transfers.book.flow.<вид>`, номер документа — если движение из документа. */
export async function BookList({ balance, rows }: { balance: Money; rows: BookRow[] }) {
  const [t, locale, settings] = await Promise.all([getTranslations('transfers.book'), getLocale(), getSettings()]);
  const money = (v: number) => formatMoney(v, { locale: locale as Locale, symbol: settings.currencySymbol });
  // Корректировка не из документа — разница «принято − сдано прошлой сменой» при открытии смены: это размен на начало, а не правка.
  const flowLabel = (r: BookRow) => (r.flow === 'correction' && !r.docNumber ? t('flow.shift_change') : t.has(`flow.${r.flow}`) ? t(`flow.${r.flow}`) : r.flow);
  return (
    <div className="flex flex-col gap-3" data-testid="cash-book">
      <KpiCard variant="light" label={t('balance')} value={money(balance)} testId="book-balance" />
      {rows.length === 0 ? <p className="text-small text-ink-muted">{t('empty')}</p> : rows.map((r, i) => (
        <ListCard key={i} title={flowLabel(r)}
          meta={`${formatDateTime(r.at, { locale: locale as Locale, timeZone: settings.timezone })}${r.docNumber ? ` · ${t('doc', { number: r.docNumber })}` : ''}`}
          value={`${r.amountDelta > 0 ? '+' : ''}${money(r.amountDelta)}`} />
      ))}
    </div>
  );
}
