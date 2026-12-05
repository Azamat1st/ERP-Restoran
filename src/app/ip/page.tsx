import { RoleHome } from '@/ui/nav/RoleHome';

/** Главная бухгалтера по ИП: карточка, «Загрузить выписку», «Сегодня», плитки; числа денежных источников подключают M10 и M11. */
export default function IpHome() {
  return <RoleHome titleKey="common.role.ip_accountant" />;
}
