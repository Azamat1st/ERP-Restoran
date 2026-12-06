// Снимки смены без сети (Z-отчёт, чек): остаются в IndexedDB (`drafts`) под id "local:<uuid>", а в строках формы лежит только этот id.
// При «Сдать» без сети снимки переезжают в элемент очереди; после отправки их стирает очередь.
import { offlineDb, type OutboxPhoto } from './idb';

export const LOCAL_PHOTO_PREFIX = 'local:';
export const localPhotoKey = (id: string) => `shift-photo:${id}`;
export const isLocalPhoto = (id: string | null | undefined): id is string => typeof id === 'string' && id.startsWith(LOCAL_PHOTO_PREFIX);

export const localPhotos = {
  /** Сохраняет снимок, возвращает id для строки формы. */
  async save(photo: Omit<OutboxPhoto, 'role'>, role: 'z_report' | 'receipt'): Promise<string> {
    const id = `${LOCAL_PHOTO_PREFIX}${crypto.randomUUID()}`;
    await (await offlineDb()).put('drafts', { savedAt: new Date().toISOString(), value: { ...photo, role } }, localPhotoKey(id));
    return id;
  },
  async load(id: string): Promise<OutboxPhoto | null> {
    return (((await (await offlineDb()).get('drafts', localPhotoKey(id)))?.value) as OutboxPhoto | undefined) ?? null;
  },
};
