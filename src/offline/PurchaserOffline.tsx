'use client';

import { useEffect } from 'react';
import type { Id, Result } from '@/domain/platform/types';
import type { PurchaseBootstrap } from '@/domain/purchasing/types';
import { NetworkBanner } from '@/ui/kit/NetworkBanner';
import { BOOTSTRAP_URL, bootstrapCache } from './bootstrap-cache';
import { deviceUser } from './device-user';
import { warnOffline } from './idb';
import { OutboxStatus } from './OutboxStatus';
import { warmShell } from './service-worker';
import { useOutboxRunner, useOutboxView, waitingCount } from './useOutbox';

/**
 * Главная закупщика: справочные данные в кэш при каждом открытии с сетью; «Нет связи», «Ждут отправки: N», «Не отправлено».
 * Главную service worker не кэширует — она всегда от сервера, поэтому её userId и есть владелец устройства; оболочку кладём заново под ним.
 */
export function PurchaserOffline({ userId, timeZone }: { userId: Id; timeZone: string }) {
  useOutboxRunner(userId);
  const { items, sent } = useOutboxView(userId);
  useEffect(() => {
    deviceUser.set(userId);
    if (!navigator.onLine) return;
    warmShell();
    fetch(BOOTSTRAP_URL, { credentials: 'same-origin' })
      .then((r) => r.json() as Promise<Result<PurchaseBootstrap>>)
      .then((r) => (r.ok ? bootstrapCache.set(r.data) : undefined))
      .catch((error: unknown) => warnOffline('bootstrap refresh', error));
  }, [userId]);
  return (
    <div className="space-y-3">
      <NetworkBanner pendingCount={waitingCount(items)} />
      <OutboxStatus items={items} sent={sent} showFailed timeZone={timeZone} />
    </div>
  );
}
