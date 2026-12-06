import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';

/** «Расходы» бухгалтера по ИП: строки только его ИП (M-36). */
export default async function IpExpensesPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return (
    <Screen titleKey="nav.expenses">
      <div data-testid="ip_expenses"><DataTable reportId="expenses" /></div>
    </Screen>
  );
}
