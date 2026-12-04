import { getLocale, getTranslations } from 'next-intl/server';
import { listLocations, listMinStock, listProducts, STOCK_LOCATION_TYPES } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { formatQty } from '@/i18n/format';
import { ActionButton, EntityForm } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { clearMinStockAction, setMinStockAction } from '../actions';
import { Fold, Row } from '../Section';

export default async function MinStockPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, locale] = await Promise.all([getTranslations(), getLocale() as Promise<Locale>]);
  const [mins, products, locs] = await Promise.all([listMinStock(ctx, {}), listProducts(ctx, { activeOnly: true }),
    listLocations(ctx, { activeOnly: true, types: [...STOCK_LOCATION_TYPES] })]);
  const productList = products.ok ? products.data : [];
  const product = new Map(productList.map((p) => [p.id, p]));
  const location = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  return (
    <div className="space-y-4">
      <Fold summary={t('catalog.minStock.title')} open>
        <p className="mb-2 text-base text-gray-600">{t('catalog.minStock.hint')}</p>
        <EntityForm submitLabelKey="common.action.save" action={setMinStockAction} fields={[
          { name: 'productId', labelKey: 'catalog.minStock.product', kind: 'select', options: productList.map((p) => ({ value: p.id, label: `${p.name}, ${t(`common.unit.${p.baseUnit}`)}` })) },
          { name: 'locationId', labelKey: 'catalog.minStock.location', kind: 'select', options: [...location].map(([value, label]) => ({ value, label })) },
          { name: 'minQty', labelKey: 'catalog.minStock.minQty', kind: 'decimal' },
        ]} />
      </Fold>
      {mins.ok && mins.data.length === 0 && <p className="py-6 text-center text-lg text-gray-600">{t('catalog.minStock.empty')}</p>}
      <ul className="space-y-2">
        {(mins.ok ? mins.data : []).map((m) => {
          const p = product.get(m.productId);
          return (
            <Row key={`${m.productId}:${m.locationId}`} title={p?.name ?? m.productId}
              meta={`${location.get(m.locationId) ?? ''} · ${formatQty(m.minQty, locale)} ${p ? t(`common.unit.${p.baseUnit}`) : ''}`}>
              <ActionButton labelKey="common.action.remove" action={clearMinStockAction.bind(null, m.productId, m.locationId)} />
            </Row>
          );
        })}
      </ul>
    </div>
  );
}
