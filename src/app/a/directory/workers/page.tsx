import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { listWorkers, WORKER_LOCATION_TYPES } from '@/domain/identity';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { resetPinAction, saveWorkerAction, setWorkerActiveAction } from '../actions';
import { Fold, Row } from '../Section';

export default async function WorkersPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, locale, settings] = await Promise.all([getTranslations(), getLocale() as Promise<Locale>, getSettings()]);
  const [workers, locs] = await Promise.all([listWorkers(ctx, {}), listLocations(ctx, { types: [...WORKER_LOCATION_TYPES] })]);
  const locations = locs.ok ? locs.data : [];
  const locationName = new Map(locations.map((l) => [l.id, l.name]));
  const fullName: FormField = { name: 'fullName', labelKey: 'identity.workers.fullName', kind: 'text' };
  const locationField: FormField = { name: 'locationId', labelKey: 'identity.workers.location', kind: 'select',
    options: locations.filter((l) => l.isActive).map((l) => ({ value: l.id, label: l.name })) };
  const pin: FormField = { name: 'pin', labelKey: 'identity.workers.pin', kind: 'password' };

  return (
    <div className="space-y-4">
      <Fold summary={t('identity.workers.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveWorkerAction.bind(null, null)} fields={[fullName, locationField, pin]} />
      </Fold>
      <ul className="space-y-2">
        {(workers.ok ? workers.data : []).map((w) => (
          <Row key={w.id} title={w.fullName} meta={[locationName.get(w.locationId), w.isActive ? null : t('identity.state.inactive'),
            w.pinLockedUntil ? t('identity.workers.lockedUntil', { time: formatDateTime(w.pinLockedUntil, { locale, timeZone: settings.timezone }) }) : null,
          ].filter(Boolean).join(' · ')}>
            <Fold summary={t('identity.state.edit')}>
              <EntityForm submitLabelKey="common.action.save" action={saveWorkerAction.bind(null, w.id)} fields={[fullName, locationField]}
                initial={{ fullName: w.fullName, locationId: w.locationId }} />
            </Fold>
            <Fold summary={t('identity.workers.resetPin')}>
              <EntityForm submitLabelKey="identity.workers.resetPin" action={resetPinAction.bind(null, w.id)} fields={[{ ...pin, labelKey: 'identity.workers.newPin' }]} />
            </Fold>
            <ActionButton labelKey={w.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setWorkerActiveAction.bind(null, w.id, !w.isActive)} />
          </Row>
        ))}
      </ul>
    </div>
  );
}
