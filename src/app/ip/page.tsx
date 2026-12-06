import { countMyTasks } from '@/domain/reports';
import { currentCtx } from '@/ui/identity/server';
import { RoleHome } from '@/ui/nav/RoleHome';

/** Главная бухгалтера по ИП: карточка «К оплате: N» (заявки своих ИП, ждущие «отправлено в банк»), «Загрузить выписку», «Сегодня», плитки. */
export default async function IpHome() {
  const ctx = await currentCtx();
  const toPay = ctx ? await countMyTasks(ctx, { source: 'payables.pay', group: 'do' }) : null;
  return <RoleHome titleKey="common.role.ip_accountant" card={{ labelKey: 'payRequests.homeCard', value: toPay ?? 0, href: '/tasks?source=payables.pay' }} />;
}
