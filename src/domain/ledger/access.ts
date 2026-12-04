// Кто что видит в документе (§4, §9, §14 D04): чистые функции без базы — их берут вид документа и files.
import type { documents } from '@/db/schema';
import type { Actor, DocStatus, DocType, Id } from '@/domain/platform/types';

type DocRow = typeof documents.$inferSelect;
const INCOMING_TYPES: DocType[] = ['purchase', 'transfer'];
const NOT_ACCEPTED: DocStatus[] = ['ordered', 'in_transit'];
const FROM_IS_LOCATION: DocType[] = ['transfer', 'supplier_return', 'issue', 'write_off'];
const TO_IS_LOCATION: DocType[] = ['purchase', 'receipt', 'output'];

/** «Откуда»-точка: явная или, у расходных видов, сама точка документа. */
export const fromLocationOf = (doc: Pick<DocRow, 'type' | 'fromLocationId' | 'locationId'>): Id | null =>
  doc.fromLocationId ?? (FROM_IS_LOCATION.includes(doc.type) ? doc.locationId : null);

/** «Куда»-точка: явная или, у приходных видов (закупка без toLocationId), сама точка документа. */
export const toLocationOf = (doc: Pick<DocRow, 'type' | 'toLocationId' | 'locationId'>): Id | null =>
  doc.toLocationId ?? (TO_IS_LOCATION.includes(doc.type) ? doc.locationId : null);

/** Цены и суммы видят только админ и закупщик (§9). */
export const seesMoney = (actor: Actor) => actor.role === 'admin' || actor.role === 'purchaser';

/** Слепой вид: принимающая сторона непринятого входящего, кроме админа и автора (§4). */
export function isBlindFor(actor: Actor, doc: Pick<DocRow, 'type' | 'status' | 'toLocationId' | 'locationId' | 'authorUserId'>): boolean {
  if (actor.role === 'admin' || actor.userId === doc.authorUserId) return false;
  return INCOMING_TYPES.includes(doc.type) && NOT_ACCEPTED.includes(doc.status) && Boolean(actor.locationId)
    && actor.locationId === toLocationOf(doc);
}

/** Админ — любой; сотрудник — свой документ или документ своей точки (откуда, куда, где). */
export function canSee(actor: Actor, doc: Pick<DocRow, 'authorUserId' | 'locationId' | 'fromLocationId' | 'toLocationId'>): boolean {
  if (actor.role === 'admin' || actor.userId === doc.authorUserId) return true;
  return Boolean(actor.locationId) && [doc.locationId, doc.fromLocationId, doc.toLocationId].includes(actor.locationId);
}
