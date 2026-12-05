// Денежная часть мира тестов (второй круг). M01 задаёт людей и их области; M03 наполнит ИП, счета, ККТ, терминалы и статьи
// в `extendMoneyWorld` — не трогая world.ts (С29).
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';

/** Идентификаторы трёх ИП мира: M03 создаёт `legal_entities` с этими id (ИП-1, ИП-2 — бухгалтер `ipacc`, ИП-3 — `ipacc2`). */
export const MONEY_WORLD_LEGAL_ENTITY_IDS = {
  ip1: '00000000-0000-4000-8000-0000000000a1',
  ip2: '00000000-0000-4000-8000-0000000000a2',
  ip3: '00000000-0000-4000-8000-0000000000a3',
} as const;

export const MONEY_WORLD_LEGAL_ENTITIES_BY_ACCOUNTANT = {
  ipacc: [MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, MONEY_WORLD_LEGAL_ENTITY_IDS.ip2],
  ipacc2: [MONEY_WORLD_LEGAL_ENTITY_IDS.ip3],
} as const;

/** ПИН работника ресторана: аванс и вторая подпись на телефоне управляющего (M-15, M-17). */
export const REST_WORKER_PIN = '5791';

/**
 * Старые тесты первого круга исходят из «в ресторане нет работников с PIN» (перевозчик текстом): они отключают работника rest1
 * одной строкой после makeWorld(). Тесты второго круга его используют.
 */
export async function deactivateRestWorker(w: { workers: { rest1Worker: { id: Id } } }): Promise<void> {
  const { getDb } = await import('@/db/client');
  const { workers } = await import('@/db/schema');
  const { eq } = await import('drizzle-orm');
  await getDb().update(workers).set({ isActive: false }).where(eq(workers.id, w.workers.rest1Worker.id));
}

export type MoneyWorldUsers = { rest1Worker: { id: Id; pin: string } };

/** Крючок M03: справочники денег мира. Сейчас справочников нет — ничего не создаёт. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function extendMoneyWorld(_tx: Tx, _world: { loc: Record<string, Id> }): Promise<void> {}
