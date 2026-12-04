import type { ReactNode } from 'react';
import type { Role } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';

const POINT_ROLES: Role[] = ['point_manager', 'cex_receiver', 'warehouse_receiver'];

/**
 * Экраны точки (R14.4): без сессии — ничего (уводит GateRedirect); закупщик, сотрудник без точки и админ без «Работать за точку» —
 * «Нет доступа». Чужую точку отсекают команды домена (FORBIDDEN): у сотрудника точка ctx — всегда точка учётки.
 */
export default async function PointLayout({ children }: { children: ReactNode }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const allowed = Boolean(ctx.actingLocationId) && (ctx.actor.role === 'admin' || POINT_ROLES.includes(ctx.actor.role));
  return allowed ? <>{children}</> : <NoAccess />;
}
