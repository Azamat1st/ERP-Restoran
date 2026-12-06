import { getSupplierDebts } from '@/domain/payables';
import { DebtList } from '@/ui/debts/DebtList';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';

/** «Долги поставщикам» точки (M-45, С24): поставки в свою точку после приёмки и вне окна пересчёта и свои расходы «в долг». Область — в домене. */
export default async function PointDebtsPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const view = await getSupplierDebts(ctx);
  if (!view.ok) return <NoAccess />;
  return (
    <Screen titleKey="nav.debts">
      <DebtList view={view.data} showCredit={false} />
    </Screen>
  );
}
