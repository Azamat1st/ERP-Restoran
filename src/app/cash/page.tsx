import { RoleHome } from '@/ui/nav/RoleHome';

/** Главная менеджера кассы: карточка, «Снять кассу», «Сегодня», плитки; остаток «На руках» подключает M06. */
export default function CashHome() {
  return <RoleHome titleKey="common.role.cash_manager" />;
}
