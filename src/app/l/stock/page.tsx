import { getLocale, getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { getPointStock, type PointStock } from '@/domain/movement';
import type { Locale } from '@/domain/platform/types';
import { formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import type { TabItem } from '@/ui/kit/tabSplit';
import { INPUT, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * `/l/stock` (§13): склад, цех и Маркет — остатки с поиском и красными минусами; ресторан и Маркет с `?view=received` —
 * «Получено за период» (отчёт received).
 * Пока на точке идёт инвентаризация, её работники видят товары без количеств (D10): сервер их и не отдаёт.
 */
export default async function PointStockPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await currentCtx();
  if (!ctx?.actingLocationId) return null;
  const [sp, locations, locale, t] = await Promise.all([searchParams, listLocations(ctx, {}), getLocale() as Promise<Locale>, getTranslations()]);
  if (!locations.ok) throw new Error(`stock locations: ${locations.error.code}`);
  const here = locations.data.find((l) => l.id === ctx.actingLocationId);
  if (!here) return <NoAccess />;
  const isMarket = here.type === 'market';
  const tabs = isMarket ? marketTabs(t) : undefined;
  if (!here.tracksStock || (isMarket && sp.view === RECEIVED_VIEW)) {
    const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' && k !== 'view' ? [[k, v]] : [])));
    return (
      <Screen titleKey="movement.stock.receivedTitle" backHref="/l" tabs={tabs && { items: tabs, activeId: RECEIVED_VIEW }}>
        <DataTable reportId="received" initialFilters={queryToFilters(params)} />
      </Screen>
    );
  }
  const q = typeof sp.q === 'string' ? sp.q.trim().slice(0, 100) : '';
  const rows = await getPointStock(ctx, { locationId: here.id, ...(q ? { search: q } : {}) });
  if (!rows.ok) return <NoAccess />;
  return (
    <Screen titleKey="movement.stock.title" backHref="/l" tabs={tabs && { items: tabs, activeId: 'stock' }}>
      <div className="space-y-4">
        <form method="get" role="search" className="flex gap-2">
          <input name="q" type="search" defaultValue={q} aria-label={t('movement.stock.search')} placeholder={t('movement.stock.search')} className={INPUT} />
          <button type="submit" className={SECONDARY_BUTTON}>{t('movement.stock.find')}</button>
        </form>
        {rows.data.blind && <p role="status" className={`rounded-card border p-3 text-body font-medium ${TONE_CLASSES.warn}`}>{t('movement.stock.counting')}</p>}
        {rows.data.rows.length === 0 ? <EmptyState titleKey="movement.stock.empty" /> : <StockList stock={rows.data} locale={locale} t={t} />}
      </div>
    </Screen>
  );
}

type T = Awaited<ReturnType<typeof getTranslations>>;

/** Маркет (решение 4 части A2B): остаток, прежнее «Получено» (`?view=received`) и документы — вкладками, как в меню `mk_stock`. */
const RECEIVED_VIEW = 'received';
const marketTabs = (t: T): TabItem[] => [
  { id: 'stock', label: t('nav.tab.balances'), href: '/l/stock' },
  { id: RECEIVED_VIEW, label: t('nav.tab.received'), href: `/l/stock?view=${RECEIVED_VIEW}` },
  { id: 'docs', label: t('nav.tab.documents'), href: '/history' },
];

function StockList({ stock, locale, t }: { stock: PointStock; locale: Locale; t: T }) {
  if (stock.blind) {
    return (
      <ul className="space-y-2">
        {stock.rows.map((r) => (
          <li key={r.productId} className={`flex items-center justify-between gap-2 rounded-card border p-3 ${TONE_CLASSES.neutral}`}>
            <span className="text-body font-medium text-ink">{r.productName}</span>
            <span className="text-small text-ink-muted">{t(`common.unit.${r.unit}`)}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="space-y-2">
      {stock.rows.map((r) => (
        <li key={r.productId} className={`flex items-center justify-between gap-2 rounded-card border p-3 ${r.negative ? TONE_CLASSES.bad : r.belowMin ? TONE_CLASSES.warn : TONE_CLASSES.neutral}`}>
          <span className="text-body font-medium text-ink">{r.productName}</span>
          <span className="text-right">
            <span className={`block text-h2 font-semibold ${r.negative ? 'text-red-text' : 'text-ink'}`}>
              {formatQty(r.qty, locale)} {t(`common.unit.${r.unit}`)}
            </span>
            {r.negative && <span className="block text-small font-semibold text-red-text">{t('movement.stock.negative')}</span>}
            {!r.negative && r.belowMin && r.minQty !== null && (
              <span className="block text-small">{t('movement.stock.belowMin')} · {t('movement.stock.min', { qty: formatQty(r.minQty, locale) })}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
