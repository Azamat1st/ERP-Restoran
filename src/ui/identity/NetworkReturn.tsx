'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useViewer } from '@/ui/kit/viewer';
import { leaveActingAction } from './actions';

/**
 * Клиентский переход на адрес сети возвращает админа в сеть (U.3.3). Proxy этого не видит: предзагрузки боковой панели он обязан
 * пропускать, а клиентский переход от них по заголовкам не отличить. Макет `/a` монтируется только при настоящем показе экрана
 * (предзагрузка эффектов не запускает), поэтому снятие act_as — здесь. `/a/act-as` — выбор места, на нём ничего не снимаем.
 */
export function NetworkReturn() {
  const pathname = usePathname();
  const viewer = useViewer();
  const isActing = viewer?.role === 'admin' && viewer.actingLocation !== null;
  const isPicker = pathname === '/a/act-as' || pathname.startsWith('/a/act-as/');
  const isSent = useRef(false);
  useEffect(() => {
    if (!isActing || isPicker || isSent.current) return;
    isSent.current = true;
    void leaveActingAction();
  }, [isActing, isPicker]);
  return null;
}
