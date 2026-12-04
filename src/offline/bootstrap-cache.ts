// Справочные данные закупки (GET /api/purchaser/bootstrap) в IndexedDB: без сети форма и проверки работают на них (§15).
import type { PurchaseBootstrap } from '@/domain/purchasing/types';
import { offlineDb } from './idb';

const KEY = 'purchaser';
export const BOOTSTRAP_URL = '/api/purchaser/bootstrap';

export const bootstrapCache = {
  async get(): Promise<PurchaseBootstrap | null> {
    return (await (await offlineDb()).get('bootstrap', KEY)) ?? null;
  },
  async set(b: PurchaseBootstrap): Promise<void> {
    await (await offlineDb()).put('bootstrap', b, KEY);
  },
};

/** Свежее из двух: по generatedAt (ISO в UTC сравнивается строкой). */
export function newestBootstrap(a: PurchaseBootstrap, b: PurchaseBootstrap | null): PurchaseBootstrap {
  return b && b.generatedAt > a.generatedAt ? b : a;
}
