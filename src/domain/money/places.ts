// Места денег (M.3.2): `ensurePlace` создаёт место при первом обращении и всегда отдаёт то же.
import { eq } from 'drizzle-orm';
import { moneyPlaces } from '@/db/schema';
import { fail } from '@/domain/ledger/failure';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import type { MoneyPlaceKind, PlaceRef } from './types';

/** Что обязано быть в ссылке места данного вида. */
const REQUIRED: Record<MoneyPlaceKind, 'locationId' | 'userId' | 'refId' | null> = {
  point_till: 'locationId', manager_cash: 'userId', main_cash: null, advance: 'userId', bank_account: 'refId',
  transit_terminal: 'refId', transit_aggregator: 'refId', transit_encashment: 'locationId',
};

export function placeKeyOf(ref: PlaceRef): string {
  const need = REQUIRED[ref.kind];
  const id = need ? ref[need] : null;
  if (need && !id) fail('VALIDATION', 'money.err.placeRef', { kind: ref.kind, need });
  return `${ref.kind}:${id ?? '-'}`;
}

/** Место денег по ссылке; создаётся при первом обращении. Повтор и гонка двух вставок дают один id. */
export async function ensurePlace(tx: Tx, ref: PlaceRef, now: Date): Promise<Id> {
  const refKey = placeKeyOf(ref);
  const [row] = await tx.insert(moneyPlaces).values({ kind: ref.kind, refKey, locationId: ref.locationId ?? null, userId: ref.userId ?? null,
    refId: ref.refId ?? null, legalEntityId: ref.legalEntityId ?? null, createdAt: now }).onConflictDoNothing().returning({ id: moneyPlaces.id });
  if (row) return row.id;
  const [existing] = await tx.select({ id: moneyPlaces.id }).from(moneyPlaces).where(eq(moneyPlaces.refKey, refKey));
  return existing.id;
}
