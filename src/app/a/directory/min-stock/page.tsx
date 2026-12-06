import { getTranslations } from 'next-intl/server';
import { listLocations, listMinStock, listProducts, MIN_STOCK_LOCATION_TYPES } from '@/domain/catalog';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { clearMinStockAction, setMinStockAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

export default async function MinStockPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const [mins, products, locs] = await Promise.all([listMinStock(ctx, {}), listProducts(ctx, { activeOnly: true }),
    listLocations(ctx, { activeOnly: true, types: [...MIN_STOCK_LOCATION_TYPES] })]);
  const productList = products.ok ? products.data : [];
  const product = new Map(productList.map((p) => [p.id, p]));
  const location = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  const editing = editId && mins.ok ? mins.data.find((m) => `${m.productId}:${m.locationId}` === editId) : undefined;
  const fields: FormField[] = [
    { name: 'productId', labelKey: 'catalog.minStock.product', kind: 'select', options: productList.map((p) => ({ value: p.id, label: `${p.name}, ${t(`common.unit.${p.baseUnit}`)}` })) },
    { name: 'locationId', labelKey: 'catalog.minStock.location', kind: 'select', options: [...location].map(([value, label]) => ({ value, label })) },
    { name: 'minQty', labelKey: 'catalog.minStock.minQty', kind: 'decimal' },
  ];
  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${product.get(editing.productId)?.name ?? ''} · ${location.get(editing.locationId) ?? ''}`}>
          <EntityForm submitLabelKey="common.action.save" action={setMinStockAction} fields={fields}
            initial={{ productId: editing.productId, locationId: editing.locationId, minQty: String(editing.minQty) }} />
          <ActionButton labelKey="common.action.remove" action={clearMinStockAction.bind(null, editing.productId, editing.locationId)} />
        </EditPanel>
      )}
      <DataTable reportId="min_stock" initialFilters={filtersFrom(sp)} editHref={editHref('min-stock')} />
      <Fold summary={t('catalog.minStock.title')} open>
        <p className="mb-2 text-small text-ink-muted">{t('catalog.minStock.hint')}</p>
        <EntityForm submitLabelKey="common.action.save" action={setMinStockAction} fields={fields} />
      </Fold>
    </div>
  );
}
