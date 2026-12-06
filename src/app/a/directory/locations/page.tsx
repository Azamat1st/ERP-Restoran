import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { can } from '@/domain/identity/permissions';
import { listLegalEntities, listLocationLegalEntities } from '@/domain/money';
import { CEX_KINDS, LOCATION_TYPES } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { saveLocationFieldsAction } from '../../money/actions';
import { saveLocationAction, setLocationActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

export default async function LocationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const locs = await listLocations(ctx, {});
  const editing = editId && locs.ok ? locs.data.find((l) => l.id === editId) : undefined;
  const canMoney = can(ctx.actor, 'money.refs.manage');
  const [managers, entities, links] = editing && canMoney
    ? await Promise.all([listUsers(ctx, { role: 'point_manager', locationId: editing.id, active: true }), listLegalEntities(ctx, { activeOnly: true }), listLocationLegalEntities(ctx)])
    : [null, null, null];
  const none = { value: '', label: t('money.refs.opt.none') };
  const moneyFields: FormField[] = [
    { name: 'shiftMode', labelKey: 'money.refs.f.shiftMode', kind: 'select', options: [
      { value: 'single', label: t('money.refs.opt.shiftSingle') }, { value: 'day_night', label: t('money.refs.opt.shiftDayNight') }] },
    { name: 'hasCashRegister', labelKey: 'money.refs.f.hasCashRegister', kind: 'checkbox' },
    { name: 'managerUserId', labelKey: 'money.refs.f.managerUserId', kind: 'select', options: [none, ...(managers?.ok ? managers.data.map((u) => ({ value: u.id, label: u.fullName })) : [])] },
    { name: 'legalEntityId', labelKey: 'money.refs.f.locationEntity', kind: 'select', options: [none, ...(entities?.ok ? entities.data.map((e) => ({ value: e.id, label: e.name })) : [])] },
  ];
  const primaryEntity = links?.ok ? links.data.find((r) => r.locationId === editing?.id && r.isPrimary)?.legalEntityId ?? '' : '';
  const fields: FormField[] = [
    { name: 'name', labelKey: 'catalog.location.name', kind: 'text' },
    { name: 'type', labelKey: 'catalog.location.type', kind: 'select', options: LOCATION_TYPES.map((type) => ({ value: type, label: t(`common.locationType.${type}`) })) },
    { name: 'cexKind', labelKey: 'catalog.location.cexKind', kind: 'select', visibleWhen: { field: 'type', value: 'cex' },
      options: CEX_KINDS.map((kind) => ({ value: kind, label: t(`common.cexKind.${kind}`) })) },
  ];
  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.name}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveLocationAction.bind(null, editing.id)} fields={fields} initial={{ name: editing.name, type: editing.type, cexKind: editing.cexKind ?? CEX_KINDS[0] }} />
          {canMoney && (
            <section aria-label={t('money.refs.block.locationMoney')} className="space-y-2">
              <h3 className="text-body font-semibold">{t('money.refs.block.locationMoney')}</h3>
              <EntityForm submitLabelKey="common.action.save" action={saveLocationFieldsAction.bind(null, editing.id)} fields={moneyFields}
                initial={{ shiftMode: editing.shiftMode ?? 'single', hasCashRegister: editing.hasCashRegister ?? false, managerUserId: editing.managerUserId ?? '', legalEntityId: primaryEntity }} />
            </section>
          )}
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
