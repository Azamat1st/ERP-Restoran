import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listProducts } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { getPriceHistory } from '@/domain/purchasing';
import { formatMoney } from '@/i18n/format';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';
import { purchaserAccess } from '../access';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** /p/prices: история цены товара (дата, поставщик, цена за единицу) и отчёт price_history. */
export default async function PricesPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const sp = await searchParams;
  const productId = typeof sp.product === 'string' ? sp.product : '';
  const [t, locale, settings, products] = await Promise.all([getTranslations('purchasing.ui.prices'), getLocale() as Promise<Locale>, getSettings(),
    listProducts(access.data, { activeOnly: true })]);
  const history = productId ? await getPriceHistory(access.data, { productId }) : null;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' && k !== 'product' ? [[k, v]] : [])));
  return (
    <Screen titleKey="purchasing.ui.prices.title" backHref="/p">
      <form method="get" className="mb-4 flex gap-2">
        <select name="product" defaultValue={productId} aria-label={t('product')} className={INPUT}>
          <option value="">{t('product')}</option>
          {(products.ok ? products.data : []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button type="submit" className={SECONDARY_BUTTON}>{t('show')}</button>
      </form>
      {history?.ok && (history.data.length === 0 ? <p className="mb-4 text-base text-gray-700">{t('empty')}</p> : (
        <ul className="mb-6 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
          {history.data.map((h) => (
            <li key={`${h.documentId}:${h.price}`} className="px-4 py-3 text-base">
              {h.date} · {h.supplierName} · <span className="font-semibold">{formatMoney(h.price, { locale, symbol: settings.currencySymbol })}</span>
            </li>
          ))}
        </ul>
      ))}
      <h2 className="mb-2 text-lg font-semibold">{t('report')}</h2>
      <DataTable reportId="price_history" initialFilters={queryToFilters(params)} />
    </Screen>
  );
}
