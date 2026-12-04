// «Ждут приёмки» (история 22): закупки и перемещения в точку — «заказано» и «в пути».
// Одно определение для счётчика колокольчика и списка «Ждут приёмки» (таск 07).
import { and, inArray, type SQL, sql } from 'drizzle-orm';
import { documents } from '@/db/schema';
import type { Id } from '@/domain/platform/types';

export const AWAITING_RECEIPT_STATUSES = ['ordered', 'in_transit'] as const;
export const AWAITING_RECEIPT_TYPES = ['purchase', 'transfer'] as const;
/** Виды, у которых «куда» без to_location_id — сама точка документа: та же семантика, что toLocationOf в ledger/access.ts. */
const TO_IS_LOCATION_TYPES = ['purchase', 'receipt', 'output'] as const;

/** Куда идёт документ, как в журнале: to_location_id, а у закупки, приёмки и выхода — location_id. */
export const destinationSql: SQL = sql`coalesce(${documents.toLocationId}, CASE WHEN ${inArray(documents.type, [...TO_IS_LOCATION_TYPES])} THEN ${documents.locationId} END)`;

/** Условие по таблице documents: документ ждёт приёмки в точке locationId. */
export function awaitingReceiptWhere(locationId: Id): SQL {
  return and(inArray(documents.status, [...AWAITING_RECEIPT_STATUSES]), inArray(documents.type, [...AWAITING_RECEIPT_TYPES]),
    sql`${destinationSql} = ${locationId}`) as SQL;
}
