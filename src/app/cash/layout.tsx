import type { ReactNode } from 'react';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';

/** Рабочее место роли `cash_manager`: только своя роль; учредитель делает эти дела из разделов сети (M-2). Без сессии уводит GateRedirect. */
export default async function CashLayout({ children }: { children: ReactNode }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  return ctx.actor.role === 'cash_manager' ? <>{children}</> : <NoAccess />;
}
