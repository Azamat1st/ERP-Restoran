import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listLocations, listProducts, type Product } from '@/domain/catalog';
import { BASE_UNITS } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField, type FormValues } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { saveProductAction, setProductActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

const IMPORT_HREF = '/a/directory/products/import';

function initialOf(p: Product): FormValues {
  const packs = Object.fromEntries([0, 1, 2].flatMap((i) => [[`pack${i + 1}Name`, p.packUnits[i]?.name ?? ''], [`pack${i + 1}Factor`, p.packUnits[i] ? String(p.packUnits[i].factor) : '']]));
  return { name: p.name, group: p.group ?? '', baseUnit: p.baseUnit, isMeat: p.isMeat, hasPieces: p.hasPieces, supplyLocationId: p.supplyLocationId ?? '',
    cutFromProductId: p.cutFromProductId ?? '', yieldPct: p.yieldPct == null ? '' : String(p.yieldPct), ...packs };
}

/** «Из какого сырья»: товары в кг, кроме самого товара; текущее сырьё остаётся в списке, даже если его отключили. */
function rawOptions(all: Product[], current: Product | undefined): { value: string; label: string }[] {
  return all.filter((p) => p.baseUnit === 'kg' && p.id !== current?.id && (p.isActive || p.id === current?.cutFromProductId))
    .map((p) => ({ value: p.id, label: p.name }));
}

/** Товары: фильтр «Проверить» (добавлены закупщиком); пустой справочник — с чего начать (история 9). */
export default async function ProductsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const [products, sources] = await Promise.all([listProducts(ctx, {}), listLocations(ctx, { activeOnly: true, types: ['warehouse', 'cex', 'market'] })]);
  const all = products.ok ? products.data : [];
  const editing = editId ? all.find((p) => p.id === editId) : undefined;
  const sourceName = new Map((sources.ok ? sources.data : []).map((l) => [l.id, l.name]));
  const fieldsFor = (current: Product | undefined): FormField[] => [
    { name: 'name', labelKey: 'catalog.product.name', kind: 'text' },
    { name: 'group', labelKey: 'catalog.product.group', kind: 'text' },
    { name: 'baseUnit', labelKey: 'catalog.product.baseUnit', kind: 'select', options: BASE_UNITS.map((u) => ({ value: u, label: t(`common.unit.${u}`) })) },
    ...[1, 2, 3].flatMap((n): FormField[] => [
      { name: `pack${n}Name`, labelKey: 'catalog.product.packName', labelValues: { n }, kind: 'text', errorKey: `packUnits.${n - 1}.name` },
      { name: `pack${n}Factor`, labelKey: 'catalog.product.packFactor', labelValues: { n }, kind: 'decimal', errorKey: `packUnits.${n - 1}.factor` },
    ]),
    { name: 'isMeat', labelKey: 'catalog.product.isMeat', kind: 'checkbox' },
    { name: 'hasPieces', labelKey: 'catalog.product.hasPieces', kind: 'checkbox' },
    { name: 'supplyLocationId', labelKey: 'catalog.product.supplyLocation', kind: 'select',
      options: [{ value: '', label: t('catalog.product.supplyPurchaser') }, ...[...sourceName].map(([value, label]) => ({ value, label }))] },
    { name: 'cutFromProductId', labelKey: 'catalog.product.cutFrom', kind: 'select',
      options: [{ value: '', label: t('catalog.product.cutFromNone') }, ...rawOptions(all, current)] },
    { name: 'yieldPct', labelKey: 'catalog.product.yieldPct', kind: 'decimal', hintKey: 'catalog.product.yieldHint' },
  ];

  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.name}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveProductAction.bind(null, editing.id)} fields={fieldsFor(editing)} initial={initialOf(editing)} />
          <ActionButton labelKey={editing.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setProductActiveAction.bind(null, editing.id, !editing.isActive)} />
        </EditPanel>
      )}
      <DataTable reportId="products" initialFilters={filtersFrom(sp)} editHref={editHref('products')} />
      <Link href={IMPORT_HREF} className={SECONDARY_BUTTON}>{t('catalog.product.import')}</Link>
      <Fold id="new-product" summary={t('catalog.product.new')} open={all.length === 0}>
        <EntityForm submitLabelKey="identity.state.create" action={saveProductAction.bind(null, null)} fields={fieldsFor(undefined)} />
      </Fold>
    </div>
  );
}
