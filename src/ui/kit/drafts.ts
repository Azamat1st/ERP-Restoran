// Черновики форм на устройстве (§13): ключ «маршрут + документ», удаляются после успешной отправки.
const PREFIX = 'erp:draft:';

type Stored = { savedAt: string; value: unknown };

/** Ключ черновика: маршрут и id документа (или new для новой формы). */
export function draftKey(route: string, documentId?: string | null): string {
  return `${route}#${documentId ?? 'new'}`;
}

function storage(): Storage | null {
  return typeof window === 'undefined' ? null : window.localStorage;
}

export const drafts = {
  save(key: string, value: unknown): void {
    try {
      storage()?.setItem(PREFIX + key, JSON.stringify({ savedAt: new Date().toISOString(), value } satisfies Stored));
    } catch {
      // Нет места или приватный режим: форма продолжает работать, теряется только автосохранение.
    }
  },
  load<T>(key: string): T | null {
    const raw = storage()?.getItem(PREFIX + key);
    if (!raw) return null;
    try {
      return (JSON.parse(raw) as Stored).value as T;
    } catch {
      storage()?.removeItem(PREFIX + key);
      return null;
    }
  },
  clear(key: string): void {
    storage()?.removeItem(PREFIX + key);
  },
  /** Все черновики устройства: ключ не несёт человека, поэтому выход и вход (forgetOfflineUser) стирают их целиком. */
  clearAll(): void {
    const store = storage();
    if (!store) return;
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => k?.startsWith(PREFIX) ?? false);
    for (const k of keys) store.removeItem(k);
  },
};
