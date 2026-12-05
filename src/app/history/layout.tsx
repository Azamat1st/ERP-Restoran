import type { ReactNode } from 'react';
import { currentCtx } from '@/ui/identity/server';
import { redirect } from 'next/navigation';

/** «История» — сотрудники (§12, отчёт my_history): без сессии — ничего (уводит GateRedirect), админ — на журнал /a/journal (D08). */
export default async function HistoryLayout({ children }: { children: ReactNode }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (ctx.actor.role === 'admin') redirect('/a/journal');
  return <>{children}</>;
}
