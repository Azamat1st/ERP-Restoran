import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { RequestsBody } from '@/ui/payRequests/RequestsScreen';

/** «Заявки на оплату» сети (M-49, M-50): создание, проверка гл. бухгалтера, утверждение учредителя, отмена. */
export default async function NetworkRequestsPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return <Screen titleKey="nav.tab.paymentRequests" backHref="/a/reports/purchases"><RequestsBody ctx={ctx} /></Screen>;
}
