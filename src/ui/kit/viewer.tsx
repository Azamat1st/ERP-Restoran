'use client';

import { createContext, type ReactNode, useContext } from 'react';
import type { Id, Role } from '@/domain/platform/types';

/** Кто смотрит экран. Заполняет SessionGate (таск 02) из сессии; null — до входа. */
export type Viewer = {
  userId: Id;
  fullName: string;
  role: Role;
  locationId: Id | null;
  /** Точка, выбранная админом в «Работать за точку». */
  actingLocation: { id: Id; name: string } | null;
};

const ViewerContext = createContext<Viewer | null>(null);

export function ViewerProvider({ viewer, children }: { viewer: Viewer | null; children: ReactNode }) {
  return <ViewerContext.Provider value={viewer}>{children}</ViewerContext.Provider>;
}

export function useViewer(): Viewer | null {
  return useContext(ViewerContext);
}
