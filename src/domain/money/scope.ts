// Область денежного учёта по роли (M.3.8). Правило видимости ДЕНЕЖНЫХ данных второго круга; цены товара режет `seesMoney`.
// Область считается из Actor (точки менеджера кассы и ИП бухгалтера он уже несёт), поэтому транзакция не нужна.
// Денежные запросы обязаны сами фильтровать по области; колонки `moneyKind: 'finance'` движок отчётов не режет.
import type { Actor, Id } from '@/domain/platform/types';

export type MoneyScope =
  | { all: true }
  | { locationIds: readonly Id[]; cashOnly?: boolean }
  | { legalEntityIds: readonly Id[]; officialOnly?: boolean }
  | { ownAdvance: Id };

/**
 * Учредитель и гл. бухгалтер — всё; управляющий — своя точка; менеджер кассы — обслуживаемые точки, только наличные;
 * бух. по ИП — его ИП, только безналичные и официальная часть; закупщик — свой подотчёт; остальные — null (денег нет).
 * Пространство (`ctx.workspace`, `act_as`) область не меняет и не расширяет: экран `/l` передаёт `actingLocationId` фильтром,
 * а проверяет его эта область.
 */
export function moneyScope(actor: Actor): MoneyScope | null {
  switch (actor.role) {
    case 'admin':
    case 'chief_accountant':
      return { all: true };
    case 'point_manager':
      return actor.locationId ? { locationIds: [actor.locationId] } : null;
    case 'cash_manager':
      return { locationIds: actor.servedLocationIds ?? [], cashOnly: true };
    case 'ip_accountant':
      return { legalEntityIds: actor.legalEntityIds ?? [], officialOnly: true };
    case 'purchaser':
      return { ownAdvance: actor.userId };
    default:
      return null;
  }
}

/** Точка попадает в область (для проверки `actingLocationId` и id из адреса). Область без точек (ИП, подотчёт) точки не открывает. */
export function scopeCoversLocation(scope: MoneyScope | null, locationId: Id | null): boolean {
  if (!scope) return false;
  if ('all' in scope) return true;
  return 'locationIds' in scope && locationId !== null && scope.locationIds.includes(locationId);
}

/** ИП попадает в область. */
export function scopeCoversLegalEntity(scope: MoneyScope | null, legalEntityId: Id | null): boolean {
  if (!scope) return false;
  if ('all' in scope) return true;
  return 'legalEntityIds' in scope && legalEntityId !== null && scope.legalEntityIds.includes(legalEntityId);
}
