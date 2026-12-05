import type { ReactNode } from 'react';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';

/** Рабочее место роли `ip_accountant`: только своя роль; учредитель делает эти дела из разделов сети (M-2). Без сессии уводит GateRedirect. */
export default async function IpLayout({ children }: { children: ReactNode }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return ctx.actor.role === 'ip_accountant' ? <>{children}</> : <NoAccess />;
}
