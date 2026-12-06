import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listStockMonths } from '@/domain/movement';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { networkCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { monthLabel } from '@/ui/payroll/sheet/format';
import { CloseMonthButton } from './CloseMonthButton';

/** «Месяцы» в «Складе» (история 14, решение 6.7 части A1): прошедшие месяцы, закрыт ли каждый; учредитель закрывает, гл. бухгалтер смотрит. */
export default async function StockMonthsPage() {
  const ctx = await networkCtx();
  if (!ctx) return null;
  const [t, locale, settings, list] = await Promise.all([getTranslations('movement.stockMonth.ui'), getLocale() as Promise<Locale>, getSettings(),
    listStockMonths(ctx)]);
  if (!list.ok) return <NoAccess />;
  return (
    <Screen>
      <p className="mb-4 text-body text-ink-muted">{t('hint')}</p>
      {list.data.length === 0 ? <EmptyState titleKey="movement.stockMonth.ui.empty" /> : (
        <ul className="space-y-2" data-testid="stock-months">
          {list.data.map((m) => {
            const text = monthLabel(m.month, locale);
            return (
              <li key={m.month} data-month={m.month} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-white px-4 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-h2 font-semibold">{text}</p>
                  {m.closed && m.closedAt
                    ? <p className="text-body text-ink-muted">{t('closedMeta', { at: formatDateTime(m.closedAt, { locale, timeZone: settings.timezone }), by: m.closedBy ?? '' })}</p>
                    : null}
                </div>
                {m.canClose ? <CloseMonthButton month={m.month} monthText={text} /> : <Tag tone={m.closed ? 'ok' : 'neutral'}>{t(m.closed ? 'closed' : 'open')}</Tag>}
              </li>
            );
          })}
        </ul>
      )}
    </Screen>
  );
}
