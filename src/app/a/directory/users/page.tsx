import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { LOCALES, ROLES } from '@/domain/platform/types';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { resetPasswordAction, saveUserAction, setUserActiveAction } from '../actions';
import { Fold, Row } from '../Section';

export default async function UsersPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const [users, locs] = await Promise.all([listUsers(ctx, {}), listLocations(ctx, {})]);
  const locations = locs.ok ? locs.data : [];
  const locationName = new Map(locations.map((l) => [l.id, l.name]));
  const select = (name: string, labelKey: string, options: { value: string; label: string }[]): FormField => ({ name, labelKey, kind: 'select', options });
  const roleField = select('role', 'identity.users.role', ROLES.map((r) => ({ value: r, label: t(`common.role.${r}`) })));
  const locationField = select('locationId', 'identity.users.location', [{ value: '', label: t('identity.users.noLocation') },
    ...locations.filter((l) => l.isActive).map((l) => ({ value: l.id, label: `${l.name} (${t(`common.locationType.${l.type}`)})` }))]);
  const localeField = select('locale', 'identity.users.locale', LOCALES.map((l) => ({ value: l, label: t(`identity.localeName.${l}`) })));
  const fullName: FormField = { name: 'fullName', labelKey: 'identity.users.fullName', kind: 'text' };
  const tempPassword: FormField = { name: 'tempPassword', labelKey: 'identity.users.tempPassword', kind: 'password' };

  return (
    <div className="space-y-4">
      <Fold summary={t('identity.users.new')}>
        <EntityForm submitLabelKey="identity.state.create" action={saveUserAction.bind(null, null)}
          fields={[fullName, { name: 'login', labelKey: 'identity.users.login', kind: 'text' }, roleField, locationField, localeField, tempPassword]} />
      </Fold>
      <ul className="space-y-2">
        {(users.ok ? users.data : []).map((u) => (
          <Row key={u.id} title={u.fullName} meta={[u.login, t(`common.role.${u.role}`), u.locationId ? locationName.get(u.locationId) : null,
            u.isActive ? null : t('identity.state.inactive'), u.mustChangePassword ? t('identity.users.mustChange') : null].filter(Boolean).join(' · ')}>
            <Fold summary={t('identity.state.edit')}>
              <EntityForm submitLabelKey="common.action.save" action={saveUserAction.bind(null, u.id)} fields={[fullName, roleField, locationField, localeField]}
                initial={{ fullName: u.fullName, role: u.role, locationId: u.locationId ?? '', locale: u.locale }} />
            </Fold>
            <Fold summary={t('identity.users.resetPassword')}>
              <EntityForm submitLabelKey="identity.users.resetPassword" action={resetPasswordAction.bind(null, u.id)}
                fields={[{ ...tempPassword, labelKey: 'identity.users.newTempPassword' }]} />
            </Fold>
            <ActionButton labelKey={u.isActive ? 'identity.state.deactivate' : 'identity.state.activate'} action={setUserActiveAction.bind(null, u.id, !u.isActive)} />
          </Row>
        ))}
      </ul>
    </div>
  );
}
