import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listLocations, listProducts, type Product } from '@/domain/catalog';
import { BASE_UNITS } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField, type FormValues } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { saveProductAction, setProductActiveAction } from '../actions';
import { Fold, Row } from '../Section';

const IMPORT_HREF = '/a/directory/products/import';

function initialOf(p: Product): FormValues {
  const packs = Object.fromEntries([0, 1, 2].flatMap((i) => [[`pack${i + 1}Name`, p.packUnits[i]?.name ?? ''], [`pack${i + 1}Factor`, p.packUnits[i] ? String(p.packUnits[i].factor) : '']]));
  return { name: p.name, group: p.group ?? '', baseUnit: p.baseUnit, isMeat: p.isMeat, hasPieces: p.hasPieces, supplyLocationId: p.supplyLocationId ?? '', ...packs };
}

/** Товары: фильтр «Проверить» (добавлены закупщиком); пустой справочник — с чего начать (история 9). */
export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ review?: string }> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, { review }] = await Promise.all([getTranslations(), searchParams]);
  const [products, sources] = await Promise.all([listProducts(ctx, {}), listLocations(ctx, { activeOnly: true, types: ['warehouse', 'cex', 'market'] })]);
  const all = products.ok ? products.data : [];
  const shown = review ? all.filter((p) => p.needsReview) : all;
  const sourceName = new Map((sources.ok ? sources.data : []).map((l) => [l.id, l.name]));
  const fields: FormField[] = [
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
  ];

  return (
    <div className="space-y-4">
      {all.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="text-lg text-gray-600">{t('catalog.product.empty')}</p>
          <a href="#new-product" className={SECONDARY_BUTTON}>{t('catalog.product.add')}</a>
          <Link href={IMPORT_HREF} className={SECONDARY_BUTTON}>{t('catalog.product.import')}</Link>
          <Link href={IMPORT_HREF} className={SECONDARY_BUTTON}>{t('catalog.product.template')}</Link>
        </div>
      )}
      <div className="flex gap-2">
        <Link href="/a/directory/products" aria-current={review ? undefined : 'page'} className={SECONDARY_BUTTON}>{t('catalog.product.filterAll')}</Link>
        <Link href="/a/directory/products?review=1" aria-current={review ? 'page' : undefined} className={SECONDARY_BUTTON}>{t('catalog.product.filterReview')}</Link>
      </div>
      <Fold id="new-product" summary={t('catalog.product.new')} open={all.length === 0}>
        <EntityForm submitLabelKey="identity.state.create" action={saveProductAction.bind(null, null)} fields={fields} />
      </Fold>
      <ul className="space-y-2">
        {shown.map((p) => (
          <Row key={p.id} title={p.name} meta={[t(`common.unit.${p.baseUnit}`), ...p.packUnits.map((u) => `${u.name} ${u.factor}`), p.group,
            p.supplyLocationId ? sourceName.get(p.supplyLocationId) : t('catalog.product.supplyPurchaser'),
            p.needsReview ? t('catalog.product.needsReview') : null, p.isActive ? null : t('identity.state.inactive')].filter(Boolean).join(' · ')}>
            <Fold summary={t('identity.state.edit')}>
              <EntityForm submitLabelKey="common.action.save" action={saveProductAction.bind(null, p.id)} fields={fields} initial={initialOf(p)} />
            </Fold>
            <ActionButton labelKey={p.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setProductActiveAction.bind(null, p.id, !p.isActive)} />
          </Row>
        ))}
      </ul>
    </div>
  );
}
