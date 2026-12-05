import { getTranslations } from 'next-intl/server';
import { listSuppliers } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listLegalEntities } from '@/domain/money';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { saveSupplierFieldsAction } from '../../money/actions';
import { saveSupplierAction, setSupplierActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const suppliers = await listSuppliers(ctx, {});
  const editing = editId && suppliers.ok ? suppliers.data.find((s) => s.id === editId) : undefined;
  const canMoney = can(ctx.actor, 'money.articles.manage');
  const entities = editing && canMoney ? await listLegalEntities(ctx, { activeOnly: true }) : null;
  const moneyFields: FormField[] = [
    { name: 'inn', labelKey: 'money.refs.f.inn', kind: 'text' },
    { name: 'kind', labelKey: 'money.refs.f.kind', kind: 'select', options: [
      { value: 'regular', label: t('money.refs.opt.kindRegular') }, { value: 'market', label: t('money.refs.opt.kindMarket') }, { value: 'service', label: t('money.refs.opt.kindService') }] },
    { name: 'debtLimit', labelKey: 'money.refs.f.debtLimit', kind: 'decimal' },
    { name: 'paymentDelayDays', labelKey: 'money.refs.f.paymentDelayDays', kind: 'decimal' },
    { name: 'defaultLegalEntityId', labelKey: 'money.refs.f.defaultLegalEntityId', kind: 'select', options: [
      { value: '', label: t('money.refs.opt.none') }, ...(entities?.ok ? entities.data.map((e) => ({ value: e.id, label: e.name })) : [])] },
  ];
  const fields: FormField[] = [
    { name: 'name', labelKey: 'catalog.supplier.name', kind: 'text' },
    { name: 'phone', labelKey: 'catalog.supplier.phone', kind: 'text' },
    { name: 'note', labelKey: 'catalog.supplier.note', kind: 'text' },
  ];
  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.name}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveSupplierAction.bind(null, editing.id)} fields={fields}
            initial={{ name: editing.name, phone: editing.phone ?? '', note: editing.note ?? '' }} />
          {canMoney && (
            <section aria-label={t('money.refs.block.supplierMoney')} className="space-y-2">
              <h3 className="text-base font-semibold">{t('money.refs.block.supplierMoney')}</h3>
              <EntityForm submitLabelKey="common.action.save" action={saveSupplierFieldsAction.bind(null, editing.id)} fields={moneyFields}
                initial={{ inn: editing.inn ?? '', kind: editing.kind ?? 'regular', debtLimit: editing.debtLimit == null ? '' : String(editing.debtLimit / 100),
                  paymentDelayDays: editing.paymentDelayDays == null ? '' : String(editing.paymentDelayDays), defaultLegalEntityId: editing.defaultLegalEntityId ?? '' }} />
            </section>
          )}
          <ActionButton labelKey={editing.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setSupplierActiveAction.bind(null, editing.id, !editing.isActive)} />
        </EditPanel>
      )}
      <DataTable reportId="suppliers" initialFilters={filtersFrom(sp)} editHref={editHref('suppliers')} />
      <Fold summary={t('catalog.supplier.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveSupplierAction.bind(null, null)} fields={fields} />
      </Fold>
    </div>
  );
}
