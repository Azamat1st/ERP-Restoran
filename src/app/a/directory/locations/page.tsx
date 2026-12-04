import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { LOCATION_TYPES } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { saveLocationAction, setLocationActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

export default async function LocationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const locs = await listLocations(ctx, {});
  const editing = editId && locs.ok ? locs.data.find((l) => l.id === editId) : undefined;
  const fields: FormField[] = [
    { name: 'name', labelKey: 'catalog.location.name', kind: 'text' },
    { name: 'type', labelKey: 'catalog.location.type', kind: 'select', options: LOCATION_TYPES.map((type) => ({ value: type, label: t(`common.locationType.${type}`) })) },
  ];
  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.name}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveLocationAction.bind(null, editing.id)} fields={fields} initial={{ name: editing.name, type: editing.type }} />
          <ActionButton labelKey={editing.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setLocationActiveAction.bind(null, editing.id, !editing.isActive)} />
        </EditPanel>
      )}
      <DataTable reportId="locations" initialFilters={filtersFrom(sp)} editHref={editHref('locations')} />
      <Fold summary={t('catalog.location.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveLocationAction.bind(null, null)} fields={fields} />
      </Fold>
    </div>
  );
}
