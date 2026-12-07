// Закрытый месяц по товару (часть A1, решение 6): одна проверка внутри ledger — её зовут `reviseDocument` и `cancelDocument`,
// поэтому ни одна команда (отгрузка, приёмка, выпуск, разделка, ревизия Маркета, отгрузка покупателю) не может её забыть.
// Месяц документа — месяц `documents.created_at` в поясе бизнеса; месяц один на всю сеть.
import { and, eq, sql } from 'drizzle-orm';
import { documents, settings, stockMovements } from '@/db/schema';
import { checkClosedEditPermit } from '@/domain/money/closedEditPermit';
import { findClosedPeriod } from '@/domain/money/periods';
import { DEFAULT_TIMEZONE, type Tx } from '@/domain/platform';
import { localDateIn } from '@/domain/platform/businessDay';
import type { Id } from '@/domain/platform/types';
import { fail } from './failure';

type DocRow = typeof documents.$inferSelect;

/** Вид и область строки `closed_periods` месяца товара. */
export const STOCK_MONTH_KIND = 'stock_month';
export const STOCK_MONTH_SCOPE = 'network';

/** Месяц документа `YYYY-MM` в поясе бизнеса. */
export const stockMonthOf = (createdAt: Date, timeZone: string): string => localDateIn(createdAt, timeZone).slice(0, 7);

/** Пояс бизнеса из настроек (до первого запуска — `DEFAULT_TIMEZONE`, как `businessDateOf`). */
export async function businessTimeZone(tx: Tx): Promise<string> {
  const [row] = await tx.select({ timezone: settings.timezone }).from(settings).where(eq(settings.id, 1));
  return row?.timezone ?? DEFAULT_TIMEZONE;
}

/** Месяц документа и id строки закрытия (null — месяц открыт). */
export async function stockMonthStatus(tx: Tx, doc: Pick<DocRow, 'createdAt'>): Promise<{ month: string; periodId: Id | null }> {
  const month = stockMonthOf(doc.createdAt, await businessTimeZone(tx));
  return { month, periodId: await findClosedPeriod(tx, STOCK_MONTH_KIND, STOCK_MONTH_SCOPE, month) };
}

/**
 * Месяц документа закрыт → нужна правка по разрешению учредителя: без него CONFLICT `ledger.err.monthClosed` {month, documentId};
 * разрешение не утверждено, на другой месяц или на другой документ → CONFLICT `money.err.closedEdit*`.
 */
export async function assertStockMonthOpen(tx: Tx, args: { doc: Pick<DocRow, 'id' | 'createdAt'>; closedEditId?: Id | null }): Promise<void> {
  const { month, periodId } = await stockMonthStatus(tx, args.doc);
  if (!periodId) return;
  if (!args.closedEditId) fail('CONFLICT', 'ledger.err.monthClosed', { month, documentId: args.doc.id });
  await checkClosedEditPermit(tx, args.closedEditId, { kind: STOCK_MONTH_KIND, scopeKey: STOCK_MONTH_SCOPE, periodKey: month, documentId: args.doc.id });
}

/** Чистые движения ревизии по (точка, товар) — чтобы понять, меняет ли исправление остаток. */
export async function netMovementsOf(tx: Tx, documentId: Id, revision: number): Promise<Map<string, string>> {
  const rows = await tx.select({ locationId: stockMovements.locationId, productId: stockMovements.productId,
    qty: sql<string>`sum(${stockMovements.qtyDelta})::text`, pieces: sql<string>`sum(${stockMovements.piecesDelta})::text` })
    .from(stockMovements).where(and(eq(stockMovements.documentId, documentId), eq(stockMovements.revision, revision)))
    .groupBy(stockMovements.locationId, stockMovements.productId);
  return new Map(rows.filter((r) => Number(r.qty) !== 0 || Number(r.pieces) !== 0)
    .map((r) => [`${r.locationId}:${r.productId}`, `${Number(r.qty)}|${Number(r.pieces)}`]));
}

export const sameMovements = (a: Map<string, string>, b: Map<string, string>): boolean =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
