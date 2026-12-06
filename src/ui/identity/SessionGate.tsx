import { type ReactNode, Suspense } from 'react';
import { TourLayer } from '@/ui/tour/TourLayer';
import { ViewerProvider } from '@/ui/kit/viewer';
import { GateRedirect } from './GateRedirect';
import { getSessionState, getViewer } from './server';

/** Корневой layout оборачивает всё приложение: «первый запуск / есть сессия» (§5) и зритель для экранов. */
export async function SessionGate({ children }: { children: ReactNode }) {
  const { setupDone, session } = await getSessionState();
  const viewer = await getViewer();
  const state = { setupDone, signedIn: session !== null, mustChangePassword: session?.mustChangePassword ?? false };
  return (
    <ViewerProvider viewer={viewer}>
      <GateRedirect state={state}>{children}</GateRedirect>
      {viewer && (
        <Suspense fallback={null}>
          <TourLayer />
        </Suspense>
      )}
    </ViewerProvider>
  );
}
