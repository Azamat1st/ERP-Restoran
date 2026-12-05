import type { ReactNode } from 'react';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';

/** «История» — сотрудники (§12, отчёт my_history): без сессии — ничего (уводит GateRedirect), админ — «Нет доступа» (у него журнал). */
export default async function HistoryLayout({ children }: { children: ReactNode }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (ctx.actor.role === 'admin') return <NoAccess />;
  return <>{children}</>;
}
