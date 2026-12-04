import type { ReactNode } from 'react';
import { NoAccess } from '@/ui/kit/NoAccess';
import { purchaserAccess } from './access';

/** Экраны закупщика: без сессии — ничего (уводит GateRedirect), чужая роль и админ без «Работать за: Закупщик» — «Нет доступа». */
export default async function PurchaserLayout({ children }: { children: ReactNode }) {
  const access = await purchaserAccess();
  if (!access.ok) return access.error.code === 'UNAUTHENTICATED' ? null : <NoAccess />;
  return <>{children}</>;
}
