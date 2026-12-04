import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listSuppliers } from '@/domain/catalog';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { saveSupplierAction, setSupplierActiveAction } from '../actions';
import { Fold, Row } from '../Section';

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ review?: string }> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, { review }] = await Promise.all([getTranslations(), searchParams]);
  const suppliers = await listSuppliers(ctx, {});
  const shown = (suppliers.ok ? suppliers.data : []).filter((s) => !review || s.needsReview);
  const fields: FormField[] = [
    { name: 'name', labelKey: 'catalog.supplier.name', kind: 'text' },
    { name: 'phone', labelKey: 'catalog.supplier.phone', kind: 'text' },
    { name: 'note', labelKey: 'catalog.supplier.note', kind: 'text' },
  ];
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Link href="/a/directory/suppliers" className={SECONDARY_BUTTON}>{t('catalog.product.filterAll')}</Link>
        <Link href="/a/directory/suppliers?review=1" className={SECONDARY_BUTTON}>{t('catalog.product.filterReview')}</Link>
      </div>
      <Fold summary={t('catalog.supplier.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveSupplierAction.bind(null, null)} fields={fields} />
      </Fold>
      {shown.length === 0 && <p className="py-6 text-center text-lg text-gray-600">{t('catalog.supplier.empty')}</p>}
      <ul className="space-y-2">
        {shown.map((s) => (
          <Row key={s.id} title={s.name} meta={[s.phone, s.note, s.needsReview ? t('catalog.product.needsReview') : null,
            s.isActive ? null : t('identity.state.inactive')].filter(Boolean).join(' · ')}>
            <Fold summary={t('identity.state.edit')}>
              <EntityForm submitLabelKey="common.action.save" action={saveSupplierAction.bind(null, s.id)} fields={fields}
                initial={{ name: s.name, phone: s.phone ?? '', note: s.note ?? '' }} />
            </Fold>
            <ActionButton labelKey={s.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setSupplierActiveAction.bind(null, s.id, !s.isActive)} />
          </Row>
        ))}
      </ul>
    </div>
  );
}
