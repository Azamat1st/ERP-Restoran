import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';

/** «Доходы» бухгалтера по ИП: поступления на счета своих ИП, безнал (С13). */
export default async function IpIncomePage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return (
    <Screen titleKey="nav.income">
      <div data-testid="ip_income"><DataTable reportId="incomes" /></div>
    </Screen>
  );
}
