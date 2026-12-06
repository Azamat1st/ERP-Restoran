import { getSupplierDebts } from '@/domain/payables';
import { DebtList } from '@/ui/debts/DebtList';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { purchaserAccess } from '../access';

/** /p/debts — вкладка «Долги» в «Отчёте поставщиков» (M-45): накладные по своим закупкам — оплачено, осталось, срок. Область — в домене. */
export default async function PurchaserDebtsPage() {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const view = await getSupplierDebts(access.data);
  if (!view.ok) return <NoAccess />;
  return (
    <Screen titleKey="nav.tab.debts" backHref="/p">
      <DebtList view={view.data} showCredit={false} />
    </Screen>
  );
}
