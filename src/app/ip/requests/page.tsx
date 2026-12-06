import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { RequestsBody } from '@/ui/payRequests/RequestsScreen';

/** «Заявки на оплату» банка ИП (M-51): утверждённые заявки своих ИП и кнопка «Отправлено в банк». */
export default async function IpRequestsPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return <Screen titleKey="nav.paymentRequests" backHref="/ip"><RequestsBody ctx={ctx} /></Screen>;
}
