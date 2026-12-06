import { getLocale, getTranslations } from 'next-intl/server';
import { listLocations, STOCK_LOCATION_TYPES } from '@/domain/catalog';
import { getBalances } from '@/domain/ledger';
import type { Locale } from '@/domain/platform/types';
import { formatQty } from '@/i18n/format';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { purchaserAccess } from '../access';
import { MinStockForm } from './MinStockForm';

/** /p/stock (история 79): остатки складов и цехов и минимальный остаток, который задаёт закупщик. */
export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const ctx = access.data;
  const q = ((await searchParams).q ?? '').trim().slice(0, 100);
  const [t, tc, locale, locs] = await Promise.all([getTranslations('purchasing.ui.stock'), getTranslations('common'), getLocale() as Promise<Locale>,
    listLocations(ctx, { activeOnly: true, types: [...STOCK_LOCATION_TYPES] })]);
  const places = locs.ok ? locs.data : [];
  const balances = await Promise.all(places.map((l) => getBalances(ctx, { locationId: l.id, search: q || undefined })));
  return (
    <Screen titleKey="purchasing.ui.stock.title" backHref="/p">
      <form method="get" className="mb-4 flex gap-2">
        <input type="search" name="q" defaultValue={q} aria-label={t('search')} placeholder={t('search')} className={INPUT} />
        <button type="submit" className={SECONDARY_BUTTON}>{t('find')}</button>
      </form>
      {places.length === 0 && <EmptyState titleKey="purchasing.ui.stock.empty" />}
      <div className="space-y-6">
        {places.map((place, i) => {
          const rows = balances[i].ok ? balances[i].data : [];
          return (
            <section key={place.id} className="space-y-2">
              <h2 className="text-h2">{place.name}</h2>
              {rows.length === 0 ? <p className="text-body text-ink-muted">{t('empty')}</p> : (
                <ul className="divide-y divide-line-divider rounded-card bg-white">
                  {rows.map((row) => (
                    <li key={row.productId} className="space-y-1 px-4 py-3">
                      <p className="text-body"><span className={`font-semibold ${row.belowMin || row.negative ? 'text-red-text' : ''}`}>{row.productName}</span>: {formatQty(row.qty, locale)} {tc(`unit.${row.unit}`)}</p>
                      <MinStockForm productId={row.productId} locationId={place.id} minQty={row.minQty} label={t('min', { name: row.productName })} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </Screen>
  );
}
