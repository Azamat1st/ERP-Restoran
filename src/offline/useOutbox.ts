'use client';

import { useEffect, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { warnOffline } from './idb';
import { FLUSH_EVERY_MS, outbox, type OutboxEntry, type SentEntry } from './outbox';
import { registerServiceWorker } from './service-worker';

/** Что лежит в очереди у пользователя и что уже ушло (номера), с подпиской на изменения; null — никого. */
export function useOutboxView(userId: Id | null): { items: OutboxEntry[]; sent: SentEntry[] } {
  const [items, setItems] = useState<OutboxEntry[]>([]);
  const [sent, setSent] = useState<SentEntry[]>([]);
  useEffect(() => {
    if (userId === null) return; // владелец не подтверждён — ничего не показываем
    let alive = true;
    const refresh = () => {
      setSent(outbox.sent());
      outbox.list(userId).then((list) => { if (alive) setItems(list); }, (error: unknown) => warnOffline('outbox list', error));
    };
    const unsubscribe = outbox.subscribe(refresh);
    refresh();
    return () => { alive = false; unsubscribe(); };
  }, [userId]);
  return { items, sent };
}

/** Отправщик очереди: при открытии, по событию online и раз в 30 с, пока страница открыта; регистрирует service worker. */
export function useOutboxRunner(userId: Id | null): void {
  useEffect(() => {
    if (userId === null) return; // владелец не подтверждён — не отправляем
    const flush = () => { outbox.flush(userId).catch((error: unknown) => warnOffline('outbox flush', error)); };
    registerServiceWorker();
    flush();
    window.addEventListener('online', flush);
    const timer = window.setInterval(flush, FLUSH_EVERY_MS);
    return () => { window.removeEventListener('online', flush); window.clearInterval(timer); };
  }, [userId]);
}

export const waitingCount = (items: OutboxEntry[]) => items.filter((i) => i.state !== 'failed').length;
