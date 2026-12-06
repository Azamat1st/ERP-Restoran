import { Screen } from '@/ui/kit/Screen';
import { RequestsBody } from '@/ui/payRequests/RequestsScreen';
import { purchaserAccess } from '../access';

/** /p/requests — вкладка «Заявки на оплату» в «Отчёте поставщиков» (M-49): закупщик создаёт заявку и видит свои. */
export default async function PurchaserRequestsPage() {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  return <Screen titleKey="nav.tab.paymentRequests" backHref="/p"><RequestsBody ctx={access.data} /></Screen>;
}
