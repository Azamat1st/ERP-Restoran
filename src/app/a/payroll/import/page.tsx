import { listLegalEntities } from '@/domain/money/refs';
import { can } from '@/domain/identity';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { ImportForm } from '@/ui/payroll/ImportForm';

/** Загрузка сотрудников из Excel или CSV (M-71): право `payroll.official.import` — гл. бухгалтер и учредитель. */
export default async function ImportEmployeesPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (!can(ctx.actor, 'payroll.official.import')) return <NoAccess />;
  const entities = await listLegalEntities(ctx, { activeOnly: true });
  return <ImportForm legalEntities={entities.ok ? entities.data.map((e) => ({ id: e.id, name: e.name })) : []} backHref="/a/payroll?tab=employees" />;
}
