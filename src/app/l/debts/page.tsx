import { getSupplierDebts } from '@/domain/payables';
import { getTranslations } from 'next-intl/server';
import { DebtList } from '@/ui/debts/DebtList';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { RequestsBody } from '@/ui/payRequests/RequestsScreen';

/** «Долги поставщикам» точки (M-45, С24) и вкладка «Заявки» (M-49): управляющий создаёт заявку на оплату своей точки. Область — в домене. */
export default async function PointDebtsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const tab = sp.tab === 'requests' ? 'requests' : 'debts';
  const tabs = [{ id: 'debts', label: t('nav.tab.debts'), href: '/l/debts' }, { id: 'requests', label: t('nav.tab.paymentRequests'), href: '/l/debts?tab=requests' }];
  if (tab === 'requests') {
    return <Screen titleKey="nav.debts" tabs={{ items: tabs, activeId: tab }}><RequestsBody ctx={ctx} locationId={ctx.actingLocationId ?? ctx.actor.locationId} /></Screen>;
  }
  const view = await getSupplierDebts(ctx);
  if (!view.ok) return <NoAccess />;
  return (
    <Screen titleKey="nav.debts" tabs={{ items: tabs, activeId: tab }}>
      <DebtList view={view.data} showCredit={false} />
    </Screen>
  );
}
