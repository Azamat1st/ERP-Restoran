import type { ReactNode } from 'react';
import { getSessionState } from '@/ui/identity/server';
import { NetworkReturn } from '@/ui/identity/NetworkReturn';
import { NoAccess } from '@/ui/kit/NoAccess';

/** Экраны сети: учредитель и гл. бухгалтер (разделы решает can() и adminCtx экрана); чужая роль, набравшая /a/… вручную, видит «Нет доступа» (история 17). Без сессии уводит SessionGate. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { session } = await getSessionState();
  if (!session || session.mustChangePassword) return null;
  if (session.actor.role !== 'admin' && session.actor.role !== 'chief_accountant') return <NoAccess />;
  return <><NetworkReturn />{children}</>;
}
