// IndexedDB телефона закупщика (§15): очередь отправки, кэш справочных данных, черновики форм с фото.
import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { DomainError, ErrorCode, Id } from '@/domain/platform/types';
import type { ShiftOfflineInput } from '@/domain/cash/offline';
import type { PurchaseBootstrap, PurchaseInput } from '@/domain/purchasing/types';

export type OutboxPhoto = { blob: Blob; exifTakenAt: string | null; fileModifiedAt: string | null; role: 'receipt' | 'invoice' | 'goods' | 'z_report' };
/** pending — ждёт отправки; login — сервер ответил 401, ждёт входа того же человека; failed — «Не отправлено» (422/403/409/404). */
export type OutboxState = 'pending' | 'login' | 'failed';
/** Ошибка элемента: отказ сервера (DomainError) или свой код SERVER_FAILURE — сервер сбоил подряд, meta.status — HTTP-код. */
export type OutboxError = Omit<DomainError, 'code'> & { code: ErrorCode | 'SERVER_FAILURE' };
type OutboxBase = { idempotencyKey: string; userId: Id; photos: OutboxPhoto[]; form: unknown;
  savedAt: string; state: OutboxState; error: OutboxError | null; attempts: number; serverFailures?: number };   // serverFailures — сбоев сервера подряд
/** Закупка: только данные формы и фото — ни адреса, ни id server action (маршрут отправки постоянный). Записи первого круга без `type` — закупки. */
export type PurchaseOutboxItem = OutboxBase & { type?: 'purchase'; payload: PurchaseInput };
/** Смена: ключ записи = submitKey; в `form.localPhotoIds` — снимки, которые стереть после отправки. */
export type ShiftOutboxItem = OutboxBase & { type: 'shift'; payload: ShiftOfflineInput };
export type OutboxItem = PurchaseOutboxItem | ShiftOutboxItem;

interface OfflineSchema extends DBSchema {
  outbox: { key: string; value: OutboxItem };
  bootstrap: { key: string; value: PurchaseBootstrap };
  drafts: { key: string; value: { savedAt: string; value: unknown } };
}

const DB_NAME = 'erp-offline';
const DB_VERSION = 1;
let opened: Promise<IDBPDatabase<OfflineSchema>> | null = null;

export function offlineDb(): Promise<IDBPDatabase<OfflineSchema>> {
  opened ??= openDB<OfflineSchema>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore('outbox', { keyPath: 'idempotencyKey' });
      db.createObjectStore('bootstrap');
      db.createObjectStore('drafts');
    },
  }).catch((error: unknown) => {
    opened = null; // следующая попытка откроет заново
    throw error;
  });
  return opened;
}

/** Сбой IndexedDB не ломает форму, но и не теряется молча. */
export function warnOffline(where: string, error: unknown): void {
  console.warn(`[offline] ${where}`, error);
}
