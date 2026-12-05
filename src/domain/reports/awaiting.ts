// «Ждут приёмки» (история 22): закупки и перемещения в точку — «заказано» и «в пути».
// Одно определение для счётчика колокольчика и списка «Ждут приёмки» (таск 07).
import { and, inArray, type SQL, sql } from 'drizzle-orm';
import { documents } from '@/db/schema';
import type { Id } from '@/domain/platform/types';
import { toLocationSql } from '@/domain/ledger/access';

export const AWAITING_RECEIPT_STATUSES = ['ordered', 'in_transit'] as const;
export const AWAITING_RECEIPT_TYPES = ['purchase', 'transfer'] as const;
/** Условие по таблице documents: документ ждёт приёмки в точке locationId; «куда» — правило ledger (toLocationSql, D11), без копии. */
export function awaitingReceiptWhere(locationId: Id): SQL {
  return and(inArray(documents.status, [...AWAITING_RECEIPT_STATUSES]), inArray(documents.type, [...AWAITING_RECEIPT_TYPES]),
    sql`${toLocationSql()} = ${locationId}`) as SQL;
}
