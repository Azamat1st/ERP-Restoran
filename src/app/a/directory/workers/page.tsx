import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listWorkers, WORKER_LOCATION_TYPES } from '@/domain/identity';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { resetPinAction, saveWorkerAction, setWorkerActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

export default async function WorkersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const [workers, locs] = await Promise.all([listWorkers(ctx, {}), listLocations(ctx, { types: [...WORKER_LOCATION_TYPES] })]);
  const locations = locs.ok ? locs.data : [];
  const editing = editId && workers.ok ? workers.data.find((w) => w.id === editId) : undefined;
  const fullName: FormField = { name: 'fullName', labelKey: 'identity.workers.fullName', kind: 'text' };
  const locationField: FormField = { name: 'locationId', labelKey: 'identity.workers.location', kind: 'select',
    options: locations.filter((l) => l.isActive).map((l) => ({ value: l.id, label: l.name })) };
  const pin: FormField = { name: 'pin', labelKey: 'identity.workers.pin', kind: 'password' };

  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.fullName}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveWorkerAction.bind(null, editing.id)} fields={[fullName, locationField]}
            initial={{ fullName: editing.fullName, locationId: editing.locationId }} />
          <Fold summary={t('identity.workers.resetPin')}>
            <EntityForm submitLabelKey="identity.workers.resetPin" action={resetPinAction.bind(null, editing.id)} fields={[{ ...pin, labelKey: 'identity.workers.newPin' }]} />
          </Fold>
          <ActionButton labelKey={editing.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setWorkerActiveAction.bind(null, editing.id, !editing.isActive)} />
        </EditPanel>
      )}
      <DataTable reportId="workers" initialFilters={filtersFrom(sp)} editHref={editHref('workers')} />
      <Fold summary={t('identity.workers.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveWorkerAction.bind(null, null)} fields={[fullName, locationField, pin]} />
      </Fold>
    </div>
  );
}
