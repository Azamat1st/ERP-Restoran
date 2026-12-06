import { getSettings, listLocations } from '@/domain/catalog';
import { listLegalEntities } from '@/domain/money/refs';
import { localDateIn } from '@/domain/platform';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { HireForm } from '@/ui/payroll/HireForm';

/** Новый сотрудник от бухгалтерии: точка или офис, ИП, ставка. Заявка идёт на проверку и утверждение. */
export default async function NewEmployeePage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return <NoAccess />;
  const [settings, locs, entities] = await Promise.all([getSettings(), listLocations(ctx, {}), listLegalEntities(ctx, { activeOnly: true })]);
  return (
    <HireForm
      locations={locs.ok ? locs.data.filter((l) => l.isActive).map((l) => ({ id: l.id, name: l.name })) : []}
      fixedLocationId={null}
      legalEntities={entities.ok ? entities.data.map((e) => ({ id: e.id, name: e.name })) : []}
      canSetRate
      currencySymbol={settings.currencySymbol}
      today={localDateIn(ctx.now, settings.timezone)}
      backHref="/a/payroll?tab=employees"
    />
  );
}
