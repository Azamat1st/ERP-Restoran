import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { LOCATION_TYPES } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { saveLocationAction, setLocationActiveAction } from '../actions';
import { Fold, Row } from '../Section';

export default async function LocationsPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const locs = await listLocations(ctx, {});
  const fields: FormField[] = [
    { name: 'name', labelKey: 'catalog.location.name', kind: 'text' },
    { name: 'type', labelKey: 'catalog.location.type', kind: 'select', options: LOCATION_TYPES.map((type) => ({ value: type, label: t(`common.locationType.${type}`) })) },
  ];
  return (
    <div className="space-y-4">
      <Fold summary={t('catalog.location.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveLocationAction.bind(null, null)} fields={fields} />
      </Fold>
      <ul className="space-y-2">
        {(locs.ok ? locs.data : []).map((l) => (
          <Row key={l.id} title={l.name} meta={[t(`common.locationType.${l.type}`), l.isPlaceholderName ? t('catalog.location.placeholder') : null,
            l.isActive ? null : t('identity.state.inactive')].filter(Boolean).join(' · ')}>
            <Fold summary={t('identity.state.edit')}>
              <EntityForm submitLabelKey="common.action.save" action={saveLocationAction.bind(null, l.id)} fields={fields} initial={{ name: l.name, type: l.type }} />
            </Fold>
            <ActionButton labelKey={l.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setLocationActiveAction.bind(null, l.id, !l.isActive)} />
          </Row>
        ))}
      </ul>
    </div>
  );
}
