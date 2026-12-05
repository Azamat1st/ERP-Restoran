import { getLocale, getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { getBalances } from '@/domain/ledger';
import type { Locale } from '@/domain/platform/types';
import { formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** `/l/stock` (§13): склад и цех — остатки с поиском и красными минусами; ресторан и Маркет — «Получено за период» (отчёт received). */
export default async function PointStockPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await currentCtx();
  if (!ctx?.actingLocationId) return null;
  const [sp, locations, locale, t] = await Promise.all([searchParams, listLocations(ctx, {}), getLocale() as Promise<Locale>, getTranslations()]);
  if (!locations.ok) throw new Error(`stock locations: ${locations.error.code}`);
  const here = locations.data.find((l) => l.id === ctx.actingLocationId);
  if (!here) return <NoAccess />;
  if (!here.tracksStock) {
    const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
    return (
      <Screen titleKey="movement.stock.receivedTitle" backHref="/l">
        <DataTable reportId="received" initialFilters={queryToFilters(params)} />
      </Screen>
    );
  }
  const q = typeof sp.q === 'string' ? sp.q.trim().slice(0, 100) : '';
  const rows = await getBalances(ctx, { locationId: here.id, ...(q ? { search: q } : {}) });
  if (!rows.ok) return <NoAccess />;
  return (
    <Screen titleKey="movement.stock.title" backHref="/l">
      <div className="space-y-4">
        <form method="get" role="search" className="flex gap-2">
          <input name="q" type="search" defaultValue={q} aria-label={t('movement.stock.search')} placeholder={t('movement.stock.search')} className={INPUT} />
          <button type="submit" className={SECONDARY_BUTTON}>{t('movement.stock.find')}</button>
        </form>
        {rows.data.length === 0 ? <EmptyState titleKey="movement.stock.empty" /> : (
          <ul className="space-y-2">
            {rows.data.map((r) => (
              <li key={r.productId} className={`flex items-center justify-between gap-2 rounded-xl border p-3 ${r.negative ? TONE_CLASSES.bad : r.belowMin ? TONE_CLASSES.warn : TONE_CLASSES.neutral}`}>
                <span className="text-base font-medium text-gray-900">{r.productName}</span>
                <span className="text-right">
                  <span className={`block text-lg font-semibold ${r.negative ? 'text-red-700' : 'text-gray-900'}`}>
                    {formatQty(r.qty, locale)} {t(`common.unit.${r.unit}`)}
                  </span>
                  {r.negative && <span className="block text-sm font-semibold text-red-700">{t('movement.stock.negative')}</span>}
                  {!r.negative && r.belowMin && r.minQty !== null && (
                    <span className="block text-sm">{t('movement.stock.belowMin')} · {t('movement.stock.min', { qty: formatQty(r.minQty, locale) })}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Screen>
  );
}
