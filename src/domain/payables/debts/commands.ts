// Команды долгов поставщикам: оплата из главной кассы, начальный остаток долга, оплата по строке выписки (внутренняя).
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { supplierDebtEntries } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { businessDateOf } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { addEntry, applyFreeCredits, lockSupplier, type Allocation } from './ledger';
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
