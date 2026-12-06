import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';

/** «Расходы» точки: отчёт expenses в области управляющего — только своя точка (M-36). */
export default async function PointExpensesPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return (
    <Screen titleKey="nav.expenses">
      <div data-testid="pt_expenses"><DataTable reportId="expenses" /></div>
    </Screen>
  );
}
