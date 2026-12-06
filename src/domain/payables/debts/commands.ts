// Команды долгов поставщикам: оплата из главной кассы, начальный остаток долга, оплата по строке выписки (внутренняя).
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { supplierDebtEntries } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { businessDateOf } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { addEntry, applyFreeCredits, entryDedupeKey, invoiceStates, lockSupplier, type Allocation } from './ledger';
import { applyPayment, type PaymentResult } from './pay';

const uuid = z.uuid('errors.field.invalid');
const key = z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid');
const kopecks = z.number('errors.field.invalid').int('errors.field.invalid').min(1, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');

/** Внутренняя (банк): оплата по строке выписки — по накладным из решения или старым первыми; платёж ИП за другое ИП — внутренний долг. */
export async function applyBankPayment(tx: Tx, ctx: Ctx, a: { lineId: Id; supplierId: Id; legalEntityId: Id | null; amount: number; allocations?: Allocation[] | null }): Promise<PaymentResult> {
  return applyPayment(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, sourceKind: 'bank_line', sourceId: a.lineId,
    allocations: a.allocations, at: ctx.now, userId: ctx.actor.userId, settled: true });
}

const openingSchema = z.object({ idempotencyKey: key, supplierId: uuid, legalEntityId: uuid.nullable().optional(), amount: kopecks, invoiceNumber: z.string().trim().max(100).optional(),
  dueDate: date.optional(), businessDate: date.optional() });

/** Начальный остаток долга по поставщику и накладной (M-8): повтор ключа не задваивает, чужой автор с тем же ключом — CONFLICT. */
export async function postOpeningSupplierDebt(ctx: Ctx, input: z.input<typeof openingSchema>): Promise<Result<{ entryId: Id; replayed: boolean }>> {
  const parsed = openingSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'debts.opening')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    await lockSupplier(tx, a.supplierId);
    const entry = await addEntry(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId ?? null, kind: 'opening', amountDelta: a.amount, sourceKind: 'opening', sourceId: a.idempotencyKey,
      invoiceNumber: a.invoiceNumber ?? null, dueDate: a.dueDate ?? null, businessDate: a.businessDate ?? (await businessDateOf(tx, ctx.now)), at: ctx.now, userId: ctx.actor.userId });
    if (!entry.created) {
      const [prior] = await tx.select({ by: supplierDebtEntries.createdBy }).from(supplierDebtEntries).where(eq(supplierDebtEntries.id, entry.id));
      if (prior?.by !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    } else await applyFreeCredits(tx, { invoiceEntryId: entry.id, at: ctx.now });
    return ok({ entryId: entry.id, replayed: !entry.created });
  }));
}

const dueSchema = z.object({ idempotencyKey: key, invoiceEntryId: uuid, dueDate: date });

/**
 * Срок оплаты накладной вручную (R37, решение 8 части C): поправка `correction` с нулевой суммой и сроком. Долги, `debtDueCheck` и задачи
 * берут последний срок сами; исправление закупки его переносит. Повтор ключа тем же автором — `replayed`, чужим — CONFLICT.
 */
export async function setInvoiceDueDate(ctx: Ctx, input: z.input<typeof dueSchema>): Promise<Result<{ replayed: boolean }>> {
  const parsed = dueSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'debts.due_date')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [head] = await tx.select({ supplierId: supplierDebtEntries.supplierId }).from(supplierDebtEntries).where(eq(supplierDebtEntries.id, a.invoiceEntryId));
    if (!head) fail('NOT_FOUND');
    await lockSupplier(tx, head.supplierId);
    const cause = { kind: 'correction', sourceKind: 'due_date', sourceId: a.idempotencyKey } as const;
    const [prior] = await tx.select({ by: supplierDebtEntries.createdBy }).from(supplierDebtEntries).where(eq(supplierDebtEntries.dedupeKey, entryDedupeKey(cause)));
    if (prior) {
      if (prior.by !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return ok<{ replayed: boolean }>({ replayed: true });
    }
    const [invoice] = await invoiceStates(tx, sql`e.id = ${a.invoiceEntryId}::uuid`);
    if (!invoice) fail('NOT_FOUND');
    if (invoice.remaining <= 0) fail('CONFLICT', 'debts.err.invoicePaid');
    const check = await tx.execute(sql`select ${a.dueDate}::date < business_date::date as early from supplier_debt_entries where id = ${invoice.id}::uuid`);
    if ((check.rows[0] as { early: boolean }).early) fail('VALIDATION', 'debts.err.dueBeforeInvoice', { fields: { dueDate: 'debts.err.dueBeforeInvoice' } });
    await addEntry(tx, { ...cause, supplierId: invoice.supplierId, legalEntityId: invoice.legalEntityId, locationId: invoice.locationId, amountDelta: 0,
      documentId: invoice.documentId, invoiceEntryId: invoice.id, dueDate: a.dueDate, at: ctx.now, userId: ctx.actor.userId });
    return ok<{ replayed: boolean }>({ replayed: false });
  }));
}
