'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { Badges } from '@/domain/reports/types';

// Один опрос GET /api/badges на страницу — для колокольчика и счётчиков меню сразу (история 60).
export const BADGES_POLL_MS = 60_000;
const BADGES_URL = '/api/badges';

/** Счётчики меню: прежние и число на значке «Задачи» (Σ count источников пространства). */
export type BadgeState = Badges & { taskCount: number };

let current: BadgeState | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());

async function refresh(): Promise<void> {
  if (document.visibilityState !== 'visible') return; // вкладка скрыта — не опрашиваем
  try {
    const response = await fetch(BADGES_URL, { cache: 'no-store' });
    if (!response.ok) return; // нет сессии или сбой сервера — прежний счётчик до следующего опроса
    const body = (await response.json()) as { ok: boolean; data?: BadgeState };
    if (body.ok && body.data) {
      current = body.data;
      notify();
    }
  } catch (error) {
    // Нет связи: счётчик остаётся прежним, следующий опрос через минуту.
    console.warn('badges.poll', error);
  }
}

const onVisible = () => {
  if (document.visibilityState === 'visible') void refresh();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refresh();
    timer = setInterval(() => void refresh(), BADGES_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    if (timer) clearInterval(timer);
    timer = null;
    document.removeEventListener('visibilitychange', onVisible);
  };
}

const noop = () => () => undefined;

/** Счётчики вошедшего; null — ещё не пришли. enabled = false — без опроса (экран входа). */
export function useBadges(enabled: boolean): BadgeState | null {
  const sub = useCallback((listener: () => void) => (enabled ? subscribe(listener) : noop()), [enabled]);
  return useSyncExternalStore(sub, () => (enabled ? current : null), () => null);
}

/** Сумма своих дел: getBadges уже обнуляет то, что роли не касается. */
export function totalOf(badges: Badges | null): number {
  if (!badges) return 0;
  return Object.values(badges).reduce((sum, n) => sum + n, 0);
}
