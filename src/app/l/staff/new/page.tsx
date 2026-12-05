import { getSettings } from '@/domain/catalog';
import { localDateIn } from '@/domain/platform';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { HireForm } from '@/ui/payroll/HireForm';

/** Заявка управляющего на приём: только своя точка и без ставки (её назначает бухгалтерия). */
export default async function NewStaffPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (!ctx.actingLocationId || ctx.actor.role !== 'point_manager') return <NoAccess />;
  const settings = await getSettings();
  return (
    <HireForm locations={[]} fixedLocationId={ctx.actingLocationId} legalEntities={[]} canSetRate={false} currencySymbol={settings.currencySymbol}
      today={localDateIn(ctx.now, settings.timezone)} backHref="/l/staff" />
  );
}
