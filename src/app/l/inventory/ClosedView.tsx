'use client';

import { useRouter } from 'next/navigation';
import type { InventorySheet } from '@/domain/movement/types';
import { useViewer } from '@/ui/kit/viewer';
import { Closed } from './Result';

/** Обёртка над Closed: после отмены админом — перерисовать страницу (статус «Отменено»). */
export function ClosedView({ sheet, authorName }: { sheet: InventorySheet; authorName: string }) {
  const router = useRouter();
  const isAdmin = useViewer()?.role === 'admin';
  return <Closed sheet={sheet} authorName={authorName} adminCancel={isAdmin} onCancelled={() => router.refresh()} />;
}
