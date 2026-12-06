// Что ведомость делает с долгами при выплате и закрытии: зачёт (M.3.5) пишется строкой долга один раз, переплата — при закрытии месяца.
import { and, eq, sql } from 'drizzle-orm';
import { employeeDebtEntries } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { addEmployeeDebtInternal } from '../debts';
import type { FullSheetRow } from '../sheet/types';

type SheetRef = { id: Id; month: string };

/** Наличными ещё к выдаче: к выдаче без «на карту» по файлу 1С, которое банк не выплатил. */
export const cashDueOf = (r: Pick<FullSheetRow, 'toPay' | 'cardPlanned' | 'cardPaid'>): number => Math.max(0, r.toPay - Math.max(0, r.cardPlanned - r.cardPaid));

/**
 * Ведомость «Выплачено»: зачёт долга по каждой строке — запись `offset` с расчётным месяцем (не уменьшает долг на начало самого месяца).
 * `round` — ревизия перехода: после отмены выплаты повторное «Выплачено» пишет зачёт заново по актуальной строке.
 */
export async function recordSheetOffsets(tx: Tx, ctx: Ctx, sheet: SheetRef, rows: readonly FullSheetRow[], round: number): Promise<void> {
  for (const r of rows) {
    if (r.offset <= 0) continue;
    await addEmployeeDebtInternal(tx, ctx, { employeeId: r.employeeId, kind: 'offset', amount: r.offset, source: { sheetId: sheet.id }, effectiveMonth: sheet.month, round, comment: null });
  }
}

/**
 * Отмена выплаты вернула ведомость «Выплачено» → «Утверждено»: обратная запись на всё, что зачёт по ней уже списал с долга
 * (чистая сумма записей `offset` ведомости по сотруднику). Следующее «Выплачено» запишет зачёт заново — без задвоения.
 */
export async function reverseSheetOffsets(tx: Tx, ctx: Ctx, sheet: SheetRef, round: number): Promise<void> {
  const applied = await tx.select({ employeeId: employeeDebtEntries.employeeId, net: sql<string>`sum(${employeeDebtEntries.amountDelta})` }).from(employeeDebtEntries)
    .where(and(eq(employeeDebtEntries.sheetId, sheet.id), eq(employeeDebtEntries.kind, 'offset'))).groupBy(employeeDebtEntries.employeeId);
  for (const row of applied) {
    const amount = -Number(row.net);
    if (amount <= 0) continue;
    await addEmployeeDebtInternal(tx, ctx, { employeeId: row.employeeId, kind: 'offset', amount, source: { sheetId: sheet.id }, effectiveMonth: sheet.month, round, reversal: true, comment: null });
  }
}

/** Ведомость «Закрыт»: к выдаче < 0 — разница становится долгом «переплата» (M.3.5). */
export async function recordSheetOverpayments(tx: Tx, ctx: Ctx, sheet: SheetRef, rows: readonly FullSheetRow[]): Promise<void> {
  for (const r of rows) {
    if (r.toPay >= 0) continue;
    await addEmployeeDebtInternal(tx, ctx, { employeeId: r.employeeId, kind: 'overpayment', amount: -r.toPay, source: { sheetId: sheet.id }, comment: null });
  }
}
