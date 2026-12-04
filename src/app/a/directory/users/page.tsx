import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { LOCALES, ROLES } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { DataTable } from '@/ui/table/DataTable';
import { resetPasswordAction, saveUserAction, setUserActiveAction } from '../actions';
import { EditPanel, editHref, filtersFrom, Fold, type SearchParams } from '../Section';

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
  const fullName: FormField = { name: 'fullName', labelKey: 'identity.users.fullName', kind: 'text' };
  const tempPassword: FormField = { name: 'tempPassword', labelKey: 'identity.users.tempPassword', kind: 'password' };

  return (
    <div className="space-y-4">
      {editing && (
        <EditPanel title={`${t('identity.state.edit')}: ${editing.fullName}`}>
          <EntityForm submitLabelKey="common.action.save" action={saveUserAction.bind(null, editing.id)} fields={[fullName, roleField, locationField, localeField]}
            initial={{ fullName: editing.fullName, role: editing.role, locationId: editing.locationId ?? '', locale: editing.locale }} />
          <Fold summary={t('identity.users.resetPassword')}>
            <EntityForm submitLabelKey="identity.users.resetPassword" action={resetPasswordAction.bind(null, editing.id)}
              fields={[{ ...tempPassword, labelKey: 'identity.users.newTempPassword' }]} />
          </Fold>
          <ActionButton labelKey={editing.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setUserActiveAction.bind(null, editing.id, !editing.isActive)} />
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
