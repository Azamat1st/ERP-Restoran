'use client';

import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';

type GateState = { setupDone: boolean; signedIn: boolean; mustChangePassword: boolean };
const PUBLIC_PATHS = ['/login', '/setup', '/offline'];

/** Куда вести с этого адреса (§5, §13): первый запуск → /setup; без сессии → вход с возвратом; временный пароль → /password. */
export function gateTarget(path: string, search: string, state: GateState): string | null {
  if (path === '/no-access') return null;
  if (!state.setupDone) return path === '/setup' ? null : '/setup';
  if (!state.signedIn) return PUBLIC_PATHS.includes(path) ? null : `/login?next=${encodeURIComponent(path + search)}`;
  if (state.mustChangePassword) return path === '/password' ? null : '/password';
  return null;
}

/**
 * Проверка «первый запуск / есть сессия» корневого layout. Адрес знает только клиент (layout его не получает),
 * поэтому уводит отсюда; данные защищают сами экраны и команды — без сессии они ничего не отдают.
 */
export function GateRedirect({ state, children }: { state: GateState; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const target = gateTarget(pathname, '', state);
  useEffect(() => {
    const full = gateTarget(pathname, window.location.search, state);
    if (full) router.replace(full);
  }, [pathname, state, router]);
  return target ? null : <>{children}</>;
}
