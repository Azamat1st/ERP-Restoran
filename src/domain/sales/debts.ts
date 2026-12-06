// Долг покупателя (решение 16 части A2B): книга `customer_debt_entries` только на вставку, долг = Σ amount_delta.
// Здесь — запись долга по отгрузке (приёмка, исправление, отмена). Гашение оплатами и поправки учредителя — таск 09.
import { eq, sql } from 'drizzle-orm';
import { customerDebtEntries, customers } from '@/db/schema';
import { fail } from '@/domain/ledger';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money } from '@/domain/platform/types';

/** Дата + n дней: календарная арифметика над 'YYYY-MM-DD' (пояс уже учтён в самой дате). */
export function plusDays(date: LocalDate, days: number): LocalDate {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Строка покупателя под блокировкой (порядок: документ → точки → покупатель). */
export async function lockCustomer(tx: Tx, customerId: Id): Promise<{ id: Id; paymentDays: number }> {
  const [row] = await tx.select({ id: customers.id, paymentDays: customers.paymentDays }).from(customers)
    .where(eq(customers.id, customerId)).for('update');
  if (!row) fail('NOT_FOUND');
  return row;
}

/**
 * Запись долга по отгрузке. Первая запись отгрузки — `shipment` со сроком = дата + срок оплаты покупателя; следующие (исправление,
 * отмена) — `correction` на разницу, срок позиции не меняют. Ноль не пишется; повтор того же ключа ничего не пишет.
 */
export async function recordSaleDebt(tx: Tx, ctx: Ctx, a: { documentId: Id; revision: number; customerId: Id; amountDelta: Money;
  businessDate: LocalDate; dedupeKey?: string }): Promise<void> {
  if (a.amountDelta === 0) return;
  const customer = await lockCustomer(tx, a.customerId);
  const [prior] = await tx.select({ id: customerDebtEntries.id }).from(customerDebtEntries)
    .where(eq(customerDebtEntries.saleDocumentId, a.documentId)).limit(1);
  const kind = prior ? 'correction' as const : 'shipment' as const;
  await tx.insert(customerDebtEntries).values({
    customerId: customer.id, kind, amountDelta: a.amountDelta, saleDocumentId: a.documentId, sourceKind: 'sale', sourceId: a.documentId,
    revision: a.revision, businessDate: a.businessDate, dueDate: kind === 'shipment' ? plusDays(a.businessDate, customer.paymentDays) : null,
    dedupeKey: a.dedupeKey ?? `sale:${a.documentId}:${a.revision}`, createdBy: ctx.actor.userId, createdAt: ctx.now,
  }).onConflictDoNothing({ target: customerDebtEntries.dedupeKey });
}

/** Долг по одной отгрузке: Σ записей отгрузки и срок записи `shipment`; записей нет — null. */
export async function saleDebtOf(tx: Tx, documentId: Id): Promise<{ amount: Money; dueDate: LocalDate | null } | null> {
  const res = await tx.execute(sql`SELECT count(*)::int AS n, coalesce(sum(sd_e.amount_delta), 0)::bigint AS amount,
      max(sd_e.due_date) FILTER (WHERE sd_e.kind = 'shipment') AS due
    FROM customer_debt_entries sd_e WHERE sd_e.sale_document_id = ${documentId}::uuid`);
  const row = res.rows[0] as { n: number; amount: string | number; due: string | null } | undefined;
  return row && row.n > 0 ? { amount: Number(row.amount), dueDate: row.due } : null;
}
