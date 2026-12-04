import { getTranslations } from 'next-intl/server';
import { listSuppliers } from '@/domain/catalog';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { saveSupplierAction, setSupplierActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const suppliers = await listSuppliers(ctx, {});
  const editing = editId && suppliers.ok ? suppliers.data.find((s) => s.id === editId) : undefined;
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
