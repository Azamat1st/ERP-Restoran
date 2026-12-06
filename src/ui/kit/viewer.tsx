'use client';

import { createContext, type ReactNode, useContext } from 'react';
import type { WorkspaceKind } from '@/domain/identity/types';
import type { CexKind, Id, Role } from '@/domain/platform/types';

/** Кто смотрит экран. Заполняет SessionGate (таск 02) из сессии; null — до входа. */
export type Viewer = {
  userId: Id;
  fullName: string;
  role: Role;
  locationId: Id | null;
  /** Точка, выбранная админом в «Работать за точку». */
  actingLocation: { id: Id; name: string } | null;
  /** Где человек работает: вид для меню, подпись и уточнение для переключателя, вид цеха; `allowedNav` — id пунктов, которые разрешает can(). */
  workspace: { kind: WorkspaceKind; value: string; label: string; detail: string | null; cexKind?: CexKind | null };
  allowedNav: readonly string[];
  /** Места для переключателя; у сотрудника одно (без выбора). */
  places: readonly { value: string; label: string; detail: string | null; kind: WorkspaceKind }[];
  /** Экскурсии, которые человек уже видел: ключ → версия (U.3.6). Приходят при входе, чтобы телефон не спрашивал сервер. */
  seenTours: Readonly<Record<string, number>>;
};

const ViewerContext = createContext<Viewer | null>(null);

export function ViewerProvider({ viewer, children }: { viewer: Viewer | null; children: ReactNode }) {
  return <ViewerContext.Provider value={viewer}>{children}</ViewerContext.Provider>;
}

export function useViewer(): Viewer | null {
  return useContext(ViewerContext);
}
