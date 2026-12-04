// Черновики форм с фото (Blob) — в IndexedDB, а не в localStorage кита: фото туда не помещаются (история 36).
import { offlineDb } from './idb';

export const formDrafts = {
  async save(key: string, value: unknown): Promise<void> {
    await (await offlineDb()).put('drafts', { savedAt: new Date().toISOString(), value }, key);
  },
  async load<T>(key: string): Promise<T | null> {
    return ((await (await offlineDb()).get('drafts', key))?.value as T | undefined) ?? null;
  },
  async clear(key: string): Promise<void> {
    await (await offlineDb()).delete('drafts', key);
  },
};
