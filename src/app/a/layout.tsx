import type { ReactNode } from 'react';
import { getSessionState } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';

/** Экраны админа: чужая роль, набравшая /a/… вручную, видит «Нет доступа» (история 17). Без сессии уводит SessionGate. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { session } = await getSessionState();
  if (!session || session.mustChangePassword) return null;
  if (session.actor.role !== 'admin') return <NoAccess />;
  return <>{children}</>;
}
