// Доступ к банку: без ИП — по роли (учредитель, гл. бухгалтер, бухгалтер по ИП); с ИП — по `can('bank.work', { legalEntityId })`, где бухгалтер видит только свои ИП.
import { can } from '@/domain/identity/permissions';
import type { Actor, Id } from '@/domain/platform/types';

export function canWorkBank(actor: Actor, legalEntityId?: Id | null): boolean {
  if (legalEntityId) return can(actor, 'bank.work', { legalEntityId });
  return actor.role === 'admin' || actor.role === 'chief_accountant' || actor.role === 'ip_accountant';
}

/** Какие ИП видит актор в банке: `null` — все (учредитель, гл. бухгалтер); список — только свои (бух. по ИП, может быть пустым). Для условия в SQL до `limit`. */
export function bankScopeIds(actor: Actor): readonly Id[] | null {
  return actor.role === 'ip_accountant' ? (actor.legalEntityIds ?? []) : null;
}
