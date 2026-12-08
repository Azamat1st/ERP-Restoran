// Аудит 2026-12 (вторая проверка, ref-cash): воспроизведение части OPS-7 на чистой логике. Черновики форм точки (кит, localStorage,
// ключ «маршрут + документ» без человека) против правила CLAUDE.md: выход и вход зовут forgetOfflineUser(), «иначе цены, черновики и PIN
// прежнего пользователя остаются на общем телефоне». Тест утверждает ПРАВИЛЬНОЕ поведение и сейчас красный. См. scratchpad/audit/ref-cash.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draftKey, drafts } from '@/ui/kit/drafts';

vi.mock('./idb', () => {
  const stores: Record<string, Map<string, unknown>> = { outbox: new Map(), bootstrap: new Map(), drafts: new Map() };
  const db = {
    get: async (store: string, key: string) => stores[store].get(key),
    getAll: async (store: string) => [...stores[store].values()],
    getAllKeys: async (store: string) => [...stores[store].keys()],
    clear: async (store: string) => { stores[store].clear(); },
    put: async (store: string, value: { idempotencyKey?: string }, key?: string) => { stores[store].set(key ?? value.idempotencyKey ?? '', { ...value }); },
    delete: async (store: string, key: string) => { stores[store].delete(key); },
  };
  return { offlineDb: async () => db, warnOffline: () => undefined };
});

const { forgetOfflineUser } = await import('./reset');

/** localStorage телефона: один на всех, кто входит с этого устройства. */
function phoneStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    clear: () => items.clear(),
    getItem: (k: string) => items.get(k) ?? null,
    key: (i: number) => [...items.keys()][i] ?? null,
    removeItem: (k: string) => { items.delete(k); },
    setItem: (k: string, v: string) => { items.set(k, v); },
  };
}

beforeEach(() => {
  const storage = phoneStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('OPS-7 (черновики): общий телефон точки, один вышел — другой вошёл', () => {
  it('черновик заявки прежнего пользователя следующему не предлагается', async () => {
    // Arrange: управляющий начал заявку (src/app/l/requests/new/RequestForm.tsx:21 — ключ без человека и точки) и не отправил
    const key = draftKey('/l/requests/new');
    drafts.save(key, { lines: [{ productId: 'rice', qty: '40' }], neededBy: '2026-12-05' });
    expect(drafts.load(key)).not.toBeNull();

    // Act: «Выйти» (LogoutForm) и вход другого человека (LoginForm) — оба пути зовут forgetOfflineUser()
    await forgetOfflineUser();
    await forgetOfflineUser();

    // Assert: DraftPrompt на той же форме читает тот же ключ — «Продолжить черновик?» с чужими строками быть не должно
    expect(drafts.load(key)).toBeNull();
  });
});
