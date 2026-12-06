// Оплата долга поставщику: запись «оплата» + распределение по накладным; излишек — предоплата (тревога через три дня без поставки).
import { inArray } from 'drizzle-orm';
import { supplierDebtEntries } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Id, Money } from '@/domain/platform/types';
import type { SupplierDebtSource } from '@/db/schema';
import { addEntry, lockSupplier, planAllocation, reconcileAllocations, writeAllocations, type Allocation } from './ledger';

export type PaymentArgs = { supplierId: Id; legalEntityId: Id | null; amount: Money; sourceKind: SupplierDebtSource; sourceId: string; allocations?: Allocation[] | null; at: Date; userId: Id | null;
  /** Платёж уже состоялся (утверждено, деньги ушли): устаревший явный план не отказывает, а пересобирается (`reconcileAllocations`). */
  settled?: boolean };
export type PaymentResult = { paymentEntryId: Id | null; prepaymentEntryId: Id | null; allocated: Money; prepayment: Money; replayed: boolean };

/** Применить платёж: сначала явные накладные, иначе старые первыми; остаток — отдельная предоплата. Повтор источника ничего не пишет. */
export async function applyPayment(tx: Tx, a: PaymentArgs): Promise<PaymentResult> {
  await lockSupplier(tx, a.supplierId);
  const keys = [`payment:${a.sourceKind}:${a.sourceId}:1`, `prepayment:${a.sourceKind}:${a.sourceId}:1`];
  const prior = await tx.select({ id: supplierDebtEntries.id, kind: supplierDebtEntries.kind, amountDelta: supplierDebtEntries.amountDelta }).from(supplierDebtEntries).where(inArray(supplierDebtEntries.dedupeKey, keys));
  if (prior.length > 0) {
    const pay = prior.find((e) => e.kind === 'payment');
    const pre = prior.find((e) => e.kind === 'prepayment');
    return { paymentEntryId: pay?.id ?? null, prepaymentEntryId: pre?.id ?? null, allocated: pay ? -pay.amountDelta : 0, prepayment: pre ? -pre.amountDelta : 0, replayed: true };
  }
  const explicit = a.settled ? await reconcileAllocations(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, explicit: a.allocations }) : a.allocations;
  const plan = await planAllocation(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, explicit });
  const allocated = plan.reduce((s, p) => s + p.amount, 0);
  const prepayment = a.amount - allocated;
  const base = { supplierId: a.supplierId, legalEntityId: a.legalEntityId, sourceKind: a.sourceKind, sourceId: a.sourceId, at: a.at, userId: a.userId };
  let paymentEntryId: Id | null = null;
  let replayed = false;
  if (allocated > 0) {
    const payment = await addEntry(tx, { ...base, kind: 'payment', amountDelta: -allocated });
    paymentEntryId = payment.id;
    replayed = !payment.created;
    if (payment.created) await writeAllocations(tx, { paymentEntryId: payment.id, paymentLegalEntityId: a.legalEntityId, plan, at: a.at });
  }
  let prepaymentEntryId: Id | null = null;
  if (prepayment > 0 && !replayed) prepaymentEntryId = (await addEntry(tx, { ...base, kind: 'prepayment', amountDelta: -prepayment })).id;
  return { paymentEntryId, prepaymentEntryId, allocated, prepayment, replayed };
}
