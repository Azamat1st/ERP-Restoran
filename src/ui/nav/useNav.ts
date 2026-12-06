'use client';

import { useMemo } from 'react';
import { useViewer } from '@/ui/kit/viewer';
import { navFor, type NavView } from './navFor';

/** Меню вошедшего: `navFor` по виду его пространства и разрешённым пунктам из `viewer`. null — до входа. */
export function useNav(): NavView | null {
  const viewer = useViewer();
  return useMemo(() => (viewer ? navFor(viewer.workspace.kind, new Set(viewer.allowedNav), { cexKind: viewer.workspace.cexKind }) : null), [viewer]);
}
