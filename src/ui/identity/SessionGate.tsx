import type { ReactNode } from 'react';
import { ViewerProvider } from '@/ui/kit/viewer';

/**
 * Заглушка таска 01. Таск 02 проверяет здесь «первый запуск / есть сессия» (§5) — серверный корневой layout
 * оборачивает в неё всё приложение — и передаёт зрителя в ViewerProvider.
 */
export async function SessionGate({ children }: { children: ReactNode }) {
  return <ViewerProvider viewer={null}>{children}</ViewerProvider>;
}
