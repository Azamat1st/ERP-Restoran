// Оплата долга поставщику: запись «оплата» + распределение по накладным; излишек — предоплата (тревога через три дня без поставки).
import { sql } from 'drizzle-orm';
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
  // Записи этого источника: обращённые (`reversePaymentBySource` пишет поправку на запись) не считаются — иначе повтор источника после отката молча не закрыл бы долг заново.
  const found = (await tx.execute(sql`select e.id, e.kind, e.amount_delta, e.revision, exists (select 1 from supplier_debt_entries c where c.kind = 'correction' and c.invoice_entry_id = e.id) as reversed
    from supplier_debt_entries e where e.kind in ('payment','prepayment') and e.source_kind = ${a.sourceKind} and e.source_id = ${a.sourceId}`)) as unknown as { rows: { id: Id; kind: string; amount_delta: string | number; revision: number; reversed: boolean }[] };
  const live = found.rows.filter((e) => !e.reversed);
  const revision = found.rows.reduce((m, e) => Math.max(m, Number(e.revision)), 0) + (live.length > 0 ? 0 : 1);
  if (live.length > 0) {
    const pay = live.find((e) => e.kind === 'payment');
    const pre = live.find((e) => e.kind === 'prepayment');
    return { paymentEntryId: pay?.id ?? null, prepaymentEntryId: pre?.id ?? null, allocated: pay ? -Number(pay.amount_delta) : 0, prepayment: pre ? -Number(pre.amount_delta) : 0, replayed: true };
  }
  const explicit = a.settled ? await reconcileAllocations(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, explicit: a.allocations }) : a.allocations;
  const plan = await planAllocation(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, explicit });
  const allocated = plan.reduce((s, p) => s + p.amount, 0);
  const prepayment = a.amount - allocated;
  const base = { supplierId: a.supplierId, legalEntityId: a.legalEntityId, sourceKind: a.sourceKind, sourceId: a.sourceId, at: a.at, userId: a.userId };
  let paymentEntryId: Id | null = null;
  let replayed = false;
  if (allocated > 0) {
    const payment = await addEntry(tx, { ...base, revision, kind: 'payment', amountDelta: -allocated });
    paymentEntryId = payment.id;
    replayed = !payment.created;
    if (payment.created) await writeAllocations(tx, { paymentEntryId: payment.id, paymentLegalEntityId: a.legalEntityId, plan, at: a.at });
  }
  let prepaymentEntryId: Id | null = null;
  if (prepayment > 0 && !replayed) prepaymentEntryId = (await addEntry(tx, { ...base, revision, kind: 'prepayment', amountDelta: -prepayment })).id;
  return { paymentEntryId, prepaymentEntryId, allocated, prepayment, replayed };
}
