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

/** Крючок M03: ИП (id из `MONEY_WORLD_LEGAL_ENTITY_IDS`, бухгалтеры — `ipacc`, `ipacc2`), счета, ККТ и терминалы ресторанов, агрегатор, системные статьи. */
export async function extendMoneyWorld(tx: Tx, world: { loc: Record<string, Id> }): Promise<void> {
  const { inArray } = await import('drizzle-orm');
  const { bankAccounts, cardTerminals, cashRegisters, deliveryAggregators, legalEntities, users } = await import('@/db/schema');
  const { ensureSystemArticles } = await import('@/domain/money/refs/systemArticles');
  const now = new Date();
  const accountants = await tx.select({ id: users.id, login: users.login }).from(users).where(inArray(users.login, ['ipacc', 'ipacc2']));
  const accountantOf = (login: string): Id | null => accountants.find((u) => u.login === login)?.id ?? null;
  const ids = MONEY_WORLD_LEGAL_ENTITY_IDS;
  await tx.insert(legalEntities).values([
    { id: ids.ip1, name: '[демо] ИП-1', inn: '000000000001', taxRegime: 'usn', accountantUserId: accountantOf('ipacc'), createdAt: now },
    { id: ids.ip2, name: '[демо] ИП-2', inn: '000000000002', taxRegime: 'usn', accountantUserId: accountantOf('ipacc'), createdAt: now },
    { id: ids.ip3, name: '[демо] ИП-3', inn: '000000000003', taxRegime: 'usn', accountantUserId: accountantOf('ipacc2'), createdAt: now },
  ]);
  const accounts = await tx.insert(bankAccounts).values([
    { legalEntityId: ids.ip1, bank: '[демо] Банк', accountNumber: '40802810000000000001', createdAt: now },
    { legalEntityId: ids.ip2, bank: '[демо] Банк', accountNumber: '40802810000000000002', createdAt: now },
    { legalEntityId: ids.ip3, bank: '[демо] Банк', accountNumber: '40802810000000000003', createdAt: now },
  ]).returning({ id: bankAccounts.id, legalEntityId: bankAccounts.legalEntityId });
  const accountOf = (le: string): Id => (accounts.find((a) => a.legalEntityId === le) as { id: Id }).id;
  const placed = [
    { locationId: world.loc.rest1, legalEntityId: ids.ip1 },
    { locationId: world.loc.rest2, legalEntityId: ids.ip2 },
  ].filter((p) => p.locationId);
  if (placed.length > 0) {
    await tx.insert(cashRegisters).values(placed.map((p, i) => ({ ...p, name: `[демо] ККТ ${i + 1}`, createdAt: now })));
    await tx.insert(cardTerminals).values(placed.map((p, i) => ({ ...p, bankAccountId: accountOf(p.legalEntityId), reconCode: `DEMO-T${i + 1}`, createdAt: now })));
  }
  await tx.insert(deliveryAggregators).values({ name: '[демо] Агрегатор', payeeMatch: 'DEMO', createdAt: now });
  await ensureSystemArticles(tx, now);
}
