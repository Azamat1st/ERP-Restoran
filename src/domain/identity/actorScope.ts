// Область человека, которую несёт Actor: точки менеджера кассы и ИП бухгалтера по ИП (M.3.8).
// Точки — таблица identity `user_locations`; ИП живут в денежном модуле (`legal_entities.accountant_user_id`), которого
// identity не импортирует, поэтому денежный модуль при старте регистрирует свой резолвер (как реестр тревог — на globalThis).
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { getDb } from '@/db/client';
import { locations, userLocations } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Id, Role } from '@/domain/platform/types';
import { CASH_LOCATION_TYPES } from './types';

type Db = Tx | ReturnType<typeof getDb>;

export type AccountantResolver = {
  /** ИП, где человек — бухгалтер. */
  legalEntityIdsOf(db: Db, userId: Id): Promise<Id[]>;
  /** Бухгалтеры ИП — получатели тревог по этому ИП. */
  accountantsOf(db: Db, legalEntityId: Id): Promise<Id[]>;
  /** «Отключить и передать»: ИП прежнего бухгалтера переходят выбранному. */
  reassign(tx: Tx, args: { fromUserId: Id; toUserId: Id }): Promise<void>;
  /** Смена роли с «бухгалтер по ИП»: привязка ИП снимается (ИП остаётся без бухгалтера). */
  release?(tx: Tx, args: { userId: Id }): Promise<void>;
};

const GLOBAL_KEY = '__erpAccountantResolver';
const scope = globalThis as unknown as Record<string, AccountantResolver | undefined>;
const NO_RESOLVER: AccountantResolver = {
  legalEntityIdsOf: async () => [],
  accountantsOf: async () => [],
  reassign: async () => {},
};

export function registerAccountantResolver(resolver: AccountantResolver): void {
  scope[GLOBAL_KEY] = resolver;
}
export const accountantResolver = (): AccountantResolver => scope[GLOBAL_KEY] ?? NO_RESOLVER;

/**
 * Выбранные точки менеджера кассы; «все активные рестораны и Маркет» — только когда строк выбора нет вовсе.
 * Если строки есть, а точки стали неактивными, область пустая: выбор не превращается во «все».
 */
export async function servedLocationIdsOf(db: Db, userId: Id): Promise<Id[]> {
  const chosen = await db.select({ id: userLocations.locationId, isActive: locations.isActive }).from(userLocations)
    .innerJoin(locations, eq(locations.id, userLocations.locationId))
    .where(eq(userLocations.userId, userId)).orderBy(asc(locations.name));
  if (chosen.length > 0) return chosen.filter((r) => r.isActive).map((r) => r.id);
  const all = await db.select({ id: locations.id }).from(locations)
    .where(and(eq(locations.isActive, true), inArray(locations.type, [...CASH_LOCATION_TYPES]))).orderBy(asc(locations.name));
  return all.map((r) => r.id);
}

/** Область для Actor: у остальных ролей пусто. */
export async function loadActorScope(db: Db, user: { id: Id; role: Role }): Promise<{ servedLocationIds: Id[]; legalEntityIds: Id[] }> {
  return {
    servedLocationIds: user.role === 'cash_manager' ? await servedLocationIdsOf(db, user.id) : [],
    legalEntityIds: user.role === 'ip_accountant' ? await accountantResolver().legalEntityIdsOf(db, user.id) : [],
  };
}
