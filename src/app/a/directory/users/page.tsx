import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { listServedSelection } from '@/domain/identity/servedList';
import { CASH_LOCATION_TYPES } from '@/domain/identity/types';
import { listLegalEntities } from '@/domain/money';
import { LOCALES, ROLES } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { resetPasswordAction, saveUserAction, setUserActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';
import { DeactivateUser, ServedLocations, TransferAccess } from './AccessExtras';

export default async function UsersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const [users, locs] = await Promise.all([listUsers(ctx, {}), listLocations(ctx, {})]);
  const locations = locs.ok ? locs.data : [];
  const editing = editId && users.ok ? users.data.find((u) => u.id === editId) : undefined;
  const select = (name: string, labelKey: string, options: { value: string; label: string }[]): FormField => ({ name, labelKey, kind: 'select', options });
  const roleField = select('role', 'identity.users.role', ROLES.map((r) => ({ value: r, label: t(`common.role.${r}`) })));
  const locationField = select('locationId', 'identity.users.location', [{ value: '', label: t('identity.users.noLocation') },
    ...locations.filter((l) => l.isActive).map((l) => ({ value: l.id, label: `${l.name} (${t(`common.locationType.${l.type}`)})` }))]);
  const localeField = select('locale', 'identity.users.locale', LOCALES.map((l) => ({ value: l, label: t(`identity.localeName.${l}`) })));
  const editingRole = editing?.role;
  const [served, entities] = editing && (editingRole === 'cash_manager' || editingRole === 'ip_accountant')
    ? await Promise.all([editingRole === 'cash_manager' ? listServedSelection(ctx, { userId: editing.id }) : null, editingRole === 'ip_accountant' ? listLegalEntities(ctx, { activeOnly: true }) : null])
    : [null, null];
  const cashLocations = locations.filter((l) => l.isActive && (CASH_LOCATION_TYPES as readonly string[]).includes(l.type)).map((l) => ({ id: l.id, label: l.name }));
  const ownEntities = (entities?.ok ? entities.data : []).filter((e) => e.accountantUserId === editing?.id).map((e) => e.name);
  const transferable = editing?.isActive && (editingRole === 'chief_accountant' || editingRole === 'ip_accountant' || editingRole === 'cash_manager');
  const candidates = transferable && users.ok ? users.data.filter((u) => u.isActive && u.role === editingRole && u.id !== editing?.id).map((u) => ({ id: u.id, label: u.fullName })) : [];
  const fullName: FormField = { name: 'fullName', labelKey: 'identity.users.fullName', kind: 'text' };
  const tempPassword: FormField = { name: 'tempPassword', labelKey: 'identity.users.tempPassword', kind: 'password' };

  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.fullName}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveUserAction.bind(null, editing.id)} fields={[fullName, roleField, locationField, localeField]}
            initial={{ fullName: editing.fullName, role: editing.role, locationId: editing.locationId ?? '', locale: editing.locale }} />
          {editing.role === 'cash_manager' && <ServedLocations key={editing.id} userId={editing.id} options={cashLocations} selected={served?.ok ? served.data : []} />}
          {editing.role === 'ip_accountant' && (
            <section className="flex flex-col gap-1" aria-label={t('network.users.legalEntities')}>
              <h3 className="text-body font-semibold text-ink">{t('network.users.legalEntities')}</h3>
              <p className="text-body text-ink">{ownEntities.length > 0 ? ownEntities.join(', ') : t('network.users.legalEntitiesNone')}</p>
              <p className="text-small text-ink-muted">{t('network.users.legalEntitiesHint')}</p>
            </section>
          )}
          <Fold summary={t('identity.users.resetPassword')}>
            <EntityForm submitLabelKey="identity.users.resetPassword" action={resetPasswordAction.bind(null, editing.id)}
              fields={[{ ...tempPassword, labelKey: 'identity.users.newTempPassword' }]} />
          </Fold>
          {transferable && <TransferAccess key={editing.id} fromUserId={editing.id} fromName={editing.fullName} candidates={candidates} />}
          {editing.isActive
            ? <DeactivateUser userId={editing.id} name={editing.fullName} />
            : <ActionButton labelKey="identity.state.activate" action={setUserActiveAction.bind(null, editing.id, true)} />}
        </EditPanel>
      )}
      <DataTable reportId="users" initialFilters={filtersFrom(sp)} editHref={editHref('users')} />
      <Fold summary={t('identity.users.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveUserAction.bind(null, null)}
          fields={[fullName, { name: 'login', labelKey: 'identity.users.login', kind: 'text' }, roleField, locationField, localeField, tempPassword]} />
      </Fold>
    </div>
  );
}
