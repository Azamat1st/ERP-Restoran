// Кто что видит в документе (§4, §9, §14 D04): чистые функции без базы — их берут вид документа и files.
import { type SQL, sql } from 'drizzle-orm';
import { documents } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import type { Actor, DocStatus, DocType, Id } from '@/domain/platform/types';
import { isRecountWindowOpen, type RecountWindowState } from '@/domain/receiving/window';

type DocRow = typeof documents.$inferSelect;
const INCOMING_TYPES: DocType[] = ['purchase', 'transfer'];
const NOT_ACCEPTED: DocStatus[] = ['ordered', 'in_transit'];
const FROM_IS_LOCATION: DocType[] = ['transfer', 'supplier_return', 'issue', 'write_off', 'sale'];
const TO_IS_LOCATION: DocType[] = ['purchase', 'receipt', 'output'];

/** «Откуда»-точка: явная или, у расходных видов, сама точка документа. */
export const fromLocationOf = (doc: Pick<DocRow, 'type' | 'fromLocationId' | 'locationId'>): Id | null =>
  doc.fromLocationId ?? (FROM_IS_LOCATION.includes(doc.type) ? doc.locationId : null);

/** «Куда»-точка: явная или, у приходных видов (закупка без toLocationId), сама точка документа. */
export const toLocationOf = (doc: Pick<DocRow, 'type' | 'toLocationId' | 'locationId'>): Id | null =>
  doc.toLocationId ?? (TO_IS_LOCATION.includes(doc.type) ? doc.locationId : null);

const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/;

/**
 * «Куда»-точка в SQL — то же правило, что toLocationOf (D11: запросы на чтение берут его отсюда, своей копии не пишут).
 * alias — алиас таблицы documents в запросе (`FROM documents d` → 'd'); без алиаса — колонки documents.
 */
export function toLocationSql(alias?: string): SQL {
  const toIsLocation = sql.join(TO_IS_LOCATION.map((t) => sql`${t}`), sql`, `);
  if (alias === undefined) {
    return sql`coalesce(${documents.toLocationId}, CASE WHEN ${documents.type} IN (${toIsLocation}) THEN ${documents.locationId} END)`;
  }
  if (!SQL_ALIAS.test(alias)) throw new Error(`toLocationSql: недопустимый алиас таблицы «${alias}»`);
  const d = sql.identifier(alias);
  return sql`coalesce(${d}.to_location_id, CASE WHEN ${d}.type IN (${toIsLocation}) THEN ${d}.location_id END)`;
}

/**
 * Цены и стоимость товара (§9, M.3.8): учредитель, закупщик и главный бухгалтер. Денежный учёт (кассы, банк, долги, зарплата)
 * режет другое правило — `moneyScope`; колонки `moneyKind: 'finance'` и поля тревог этим правилом не режутся.
 */
export const seesMoney = (actor: Actor) => actor.role === 'admin' || actor.role === 'purchaser' || actor.role === 'chief_accountant';

/**
 * Слепой вид: принимающая сторона входящего, кроме админа и автора, — до приёмки (§4) и после неё, пока открыто окно пересчёта
 * (§9, D06; правило — receiving.isRecountWindowOpen, состояние окна готовит вызывающий через receiving.recountWindowFor).
 * Окно обязательно и без значения по умолчанию: `null` значит «окна нет», и принятый документ уже не слеп — вызов, забывший окно,
 * открыл бы принимающему числа до пересчёта.
 */
export function isBlindFor(actor: Actor, doc: Pick<DocRow, 'type' | 'status' | 'toLocationId' | 'locationId' | 'authorUserId'>,
  recountWindow: RecountWindowState | null): boolean {
  if (actor.role === 'admin' || actor.userId === doc.authorUserId) return false;
  if (!INCOMING_TYPES.includes(doc.type) || !actor.locationId || actor.locationId !== toLocationOf(doc)) return false;
  return NOT_ACCEPTED.includes(doc.status) || isRecountWindowOpen(recountWindow);
}

/** Админ — любой; сотрудник — свой документ или документ своей точки (откуда, куда, где); отгрузку покупателю — и тот, кто её исправляет
 *  (`sale.correct`: гл. бухгалтер без точки, ревью 08 №4). */
export function canSee(actor: Actor, doc: Pick<DocRow, 'type' | 'authorUserId' | 'locationId' | 'fromLocationId' | 'toLocationId'>): boolean {
  if (actor.role === 'admin' || actor.userId === doc.authorUserId) return true;
  if (doc.type === 'sale' && can(actor, 'sale.correct')) return true;
  return Boolean(actor.locationId) && [doc.locationId, doc.fromLocationId, doc.toLocationId].includes(actor.locationId);
}

/** «Откуда» в SQL — то же правило, что `fromLocationOf`: `from_location_id`, иначе точка документа у видов, где она и есть «откуда». */
export function fromLocationSql(alias: string): SQL {
  const fromIsLocation = sql.join(FROM_IS_LOCATION.map((t) => sql`${t}`), sql`, `);
  const a = sql.raw(alias);
  return sql`coalesce(${a}.from_location_id, CASE WHEN ${a}.type IN (${fromIsLocation}) THEN ${a}.location_id END)`;
}
