// Книга долгов поставщикам: записи, распределения (старые накладные первыми), поправки. Все записи — только вставка.
// Долг по накладной = сумма записи + поправки − распределения; свободный кредит (предоплата, претензия, возврат) гасит следующие накладные.
import { eq, sql, type SQL } from 'drizzle-orm';
import { debtAllocations, interEntityDebts, supplierDebtEntries, suppliers, type SupplierDebtKind, type SupplierDebtSource } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { fail } from '@/domain/ledger/failure';
import { businessDateOf } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Id, Money } from '@/domain/platform/types';

export const INVOICE_KINDS: readonly SupplierDebtKind[] = ['invoice', 'expense_on_credit', 'opening'];
const invoiceKindsSql = sql.raw(INVOICE_KINDS.map((k) => `'${k}'`).join(','));
const CREDIT_KINDS_SQL = sql.raw(`'payment','prepayment','claim','return'`);

export type EntryArgs = { supplierId: Id; legalEntityId?: Id | null; locationId?: Id | null; kind: SupplierDebtKind; amountDelta: Money; documentId?: Id | null;
  sourceKind: SupplierDebtSource; sourceId: string; revision?: number; invoiceEntryId?: Id | null; invoiceNumber?: string | null; dueDate?: string | null;
  at: Date; userId?: Id | null; businessDate?: string };
export type InvoiceState = { id: Id; supplierId: Id; legalEntityId: Id | null; locationId: Id | null; kind: SupplierDebtKind; amount: Money; paid: Money; remaining: Money;
  documentId: Id | null; invoiceNumber: string | null; dueDate: string | null; businessDate: string; createdBy: Id | null; createdAt: Date };
type Rows = { rows: Record<string, unknown>[] };
const num = (v: unknown): number => Number(v ?? 0);

/**
 * Блокировка поставщика: распределения одного поставщика идут по очереди. `FOR NO KEY UPDATE`: книгу друг от друга она закрывает так же,
 * но не спорит с `FOR KEY SHARE`, который вставка документа со ссылкой на поставщика (FK) ставит раньше, — две записи с одним поставщиком
 * с `FOR UPDATE` ждали друг друга накрест (40P01). Порядок: источник → точки товара → места денег → книга контрагента.
 */
export async function lockSupplier(tx: Tx, supplierId: Id): Promise<{ paymentDelayDays: number | null; name: string; defaultLegalEntityId: Id | null }> {
  const [s] = await tx.select({ days: suppliers.paymentDelayDays, name: suppliers.name, le: suppliers.defaultLegalEntityId }).from(suppliers).where(eq(suppliers.id, supplierId)).for('no key update');
  if (!s) fail('NOT_FOUND', 'debts.err.supplierNotFound');
  return { paymentDelayDays: s.days, name: s.name, defaultLegalEntityId: s.le };
}

/** Ключ причины записи книги (`dedupe_key`): по нему `addEntry` узнаёт повтор, а команды — уже записанное (повтор ключа идемпотентности). */
export const entryDedupeKey = (a: Pick<EntryArgs, 'kind' | 'sourceKind' | 'sourceId' | 'revision'>): string =>
  `${a.kind}:${a.sourceKind}:${a.sourceId}:${a.revision ?? 1}`;

/** Источник поправки-разворота записи (накладной или оплаты): его пишут `reverseBySource` и `reversePaymentBySource`, по нему узнают развёрнутую запись. */
export const reversalSourceId = (entryId: Id): string => `reverse:${entryId}`;

/** Запись книги; повтор того же ключа причины — прежняя запись (`created: false`). */
export async function addEntry(tx: Tx, a: EntryArgs): Promise<{ id: Id; created: boolean }> {
  const revision = a.revision ?? 1;
  const dedupeKey = entryDedupeKey(a);
  const [row] = await tx.insert(supplierDebtEntries).values({ supplierId: a.supplierId, legalEntityId: a.legalEntityId ?? null, locationId: a.locationId ?? null, kind: a.kind,
    amountDelta: a.amountDelta, documentId: a.documentId ?? null, sourceKind: a.sourceKind, sourceId: a.sourceId, revision, invoiceEntryId: a.invoiceEntryId ?? null,
    invoiceNumber: a.invoiceNumber ?? null, dueDate: a.dueDate ?? null, businessDate: a.businessDate ?? (await businessDateOf(tx, a.at)), dedupeKey,
    createdBy: a.userId ?? null, createdAt: a.at }).onConflictDoNothing({ target: supplierDebtEntries.dedupeKey }).returning({ id: supplierDebtEntries.id });
  if (row) return { id: row.id, created: true };
  const [existing] = await tx.select({ id: supplierDebtEntries.id }).from(supplierDebtEntries).where(eq(supplierDebtEntries.dedupeKey, dedupeKey));
  return { id: existing.id, created: false };
}

const mapInvoice = (r: Record<string, unknown>): InvoiceState => ({ id: r.id as Id, supplierId: r.supplier_id as Id, legalEntityId: (r.legal_entity_id as Id) ?? null,
  locationId: (r.location_id as Id) ?? null, kind: r.kind as SupplierDebtKind, amount: num(r.amount), paid: num(r.paid), remaining: num(r.remaining),
  documentId: (r.document_id as Id) ?? null, invoiceNumber: (r.invoice_number as string) ?? null, dueDate: (r.due_date as string) ?? null,
  businessDate: r.business_date as string, createdBy: (r.created_by as Id) ?? null, createdAt: new Date(r.created_at as string) });

/** Сумма накладной-записи `alias` с поправками — одна арифметика для `invoiceStates` и журнала закупок. Алиасы — `ia_`. */
export const invoiceAmountSql = (alias: string): SQL => sql.raw(`(${alias}.amount_delta + coalesce((select sum(ia_c.amount_delta) from supplier_debt_entries ia_c
  where ia_c.kind = 'correction' and ia_c.invoice_entry_id = ${alias}.id), 0))`);
/**
 * Расходы смен «в долг» для ОПиУ: расход признаётся при возникновении долга, его оплата (`debt_payment`) в ОПиУ не входит (ADR 0013).
 * Сумма — запись `expense_on_credit` с поправками (откат прошлой ревизии смены обнуляет её), точка — точка записи, статья и день —
 * из строки смены, как у расхода из кассы. Колонки: `location_id`, `article_id`, `day`, `amount`. Алиасы — `ec_`.
 */
export const expenseOnCreditSql = (): SQL => sql`SELECT ec_e.location_id, ec_l.article_id, ec_r.business_date AS day, ${invoiceAmountSql('ec_e')} AS amount
  FROM supplier_debt_entries ec_e JOIN shift_lines ec_l ON ec_l.id::text = ec_e.source_id
  JOIN shifts ec_s ON ec_s.id = ec_l.shift_id JOIN daily_reports ec_r ON ec_r.id = ec_s.report_id
  WHERE ec_e.kind = 'expense_on_credit' AND ec_e.source_kind = 'shift_line'`;
/** Распределено на накладную-запись `alias`: оплаты, претензии, возвраты, предоплата. */
export const invoicePaidSql = (alias: string): SQL => sql.raw(`coalesce((select sum(ia_a.amount) from debt_allocations ia_a where ia_a.invoice_entry_id = ${alias}.id), 0)`);

/** Накладные-записи с суммой, оплатой и остатком; `where` — условие по алиасу `e`. Номер и срок берутся из последней поправки, если она их несёт. */
export async function invoiceStates(tx: Tx, where: ReturnType<typeof sql>): Promise<InvoiceState[]> {
  const res = (await tx.execute(sql`
    select e.id, e.supplier_id, e.legal_entity_id, e.location_id, e.kind, e.document_id, e.business_date, e.created_by, e.created_at,
      ${invoiceAmountSql('e')} as amount, ${invoicePaidSql('e')} as paid, ${invoiceAmountSql('e')} - ${invoicePaidSql('e')} as remaining,
      coalesce((select c.invoice_number from supplier_debt_entries c where c.invoice_entry_id = e.id and c.invoice_number is not null order by c.created_at desc, c.id desc limit 1), e.invoice_number) as invoice_number,
      coalesce((select c.due_date from supplier_debt_entries c where c.invoice_entry_id = e.id and c.due_date is not null order by c.created_at desc, c.id desc limit 1), e.due_date) as due_date
    from supplier_debt_entries e where e.kind in (${invoiceKindsSql}) and ${where} order by e.business_date, e.created_at, e.id`)) as unknown as Rows;
  return res.rows.map(mapInvoice);
}

type Credit = { id: Id; legalEntityId: Id | null; kind: SupplierDebtKind; free: Money };
/** Свободный кредит поставщика: предоплата, претензия, возврат (и недораспределённая оплата) без накладной, старые первыми. */
export async function freeCredits(tx: Tx, supplierId: Id): Promise<Credit[]> {
  const res = (await tx.execute(sql`
    select e.id, e.legal_entity_id, e.kind, -(e.amount_delta + coalesce((select sum(c.amount_delta) from supplier_debt_entries c where c.kind = 'correction' and c.invoice_entry_id = e.id), 0))
      - coalesce((select sum(a.amount) from debt_allocations a where a.payment_entry_id = e.id), 0) as free
    from supplier_debt_entries e where e.supplier_id = ${supplierId}::uuid and e.kind in (${CREDIT_KINDS_SQL}) order by e.business_date, e.created_at, e.id`)) as unknown as Rows;
  return res.rows.map((r) => ({ id: r.id as Id, legalEntityId: (r.legal_entity_id as Id) ?? null, kind: r.kind as SupplierDebtKind, free: num(r.free) })).filter((c) => c.free > 0);
}

export type Allocation = { invoiceEntryId: Id; amount: Money };

/**
 * Чьи деньги гасят накладную без явной раскладки («старые первыми»): своего ИП, а накладную без ИП (расход смены «в долг», закупка
 * у поставщика без ИП по умолчанию) — любого: плательщик у такого долга не назначен. Одно правило для оплаты, предоплаты и сверки плана.
 */
const paysInvoiceOf = (invoiceLegalEntityId: Id | null, payerLegalEntityId: Id | null): boolean =>
  invoiceLegalEntityId === null || invoiceLegalEntityId === payerLegalEntityId;

/** План распределения суммы: явный (проверяется) или по старым накладным; `preferDocumentId` — накладные этой закупки первыми. */
export async function planAllocation(tx: Tx, a: { supplierId: Id; legalEntityId: Id | null; amount: Money; explicit?: Allocation[] | null; anyEntity?: boolean;
  preferDocumentId?: Id | null }): Promise<Allocation[]> {
  const open = (await invoiceStates(tx, sql`e.supplier_id = ${a.supplierId}::uuid`)).filter((i) => i.remaining > 0);
  if (a.explicit && a.explicit.length > 0) {
    const byId = new Map(open.map((i) => [i.id, i]));
    const seen = new Set<Id>();
    let total = 0;
    for (const x of a.explicit) {
      const inv = byId.get(x.invoiceEntryId);
      if (!inv || seen.has(x.invoiceEntryId) || !Number.isSafeInteger(x.amount) || x.amount <= 0) fail('VALIDATION', 'debts.err.allocation');
      if (x.amount > inv.remaining) fail('VALIDATION', 'debts.err.exceedsInvoice', { remaining: inv.remaining });
      seen.add(x.invoiceEntryId);
      total += x.amount;
    }
    if (total > a.amount) fail('VALIDATION', 'debts.err.allocationOverPayment');
    return a.explicit;
  }
  const pool = open.filter((i) => a.anyEntity || paysInvoiceOf(i.legalEntityId, a.legalEntityId));
  const ordered = a.preferDocumentId ? [...pool.filter((i) => i.documentId === a.preferDocumentId), ...pool.filter((i) => i.documentId !== a.preferDocumentId)] : pool;
  const plan: Allocation[] = [];
  let left = a.amount;
  for (const inv of ordered) {
    if (left <= 0) break;
    const part = Math.min(left, inv.remaining);
    plan.push({ invoiceEntryId: inv.id, amount: part });
    left -= part;
  }
  return plan;
}

/** Записать распределения; платёж ИП за накладную другого ИП — внутренний долг между ИП. */
export async function writeAllocations(tx: Tx, a: { paymentEntryId: Id; paymentLegalEntityId: Id | null; plan: Allocation[]; at: Date }): Promise<void> {
  if (a.plan.length === 0) return;
  await tx.insert(debtAllocations).values(a.plan.map((p) => ({ paymentEntryId: a.paymentEntryId, invoiceEntryId: p.invoiceEntryId, amount: p.amount, createdAt: a.at })));
  if (!a.paymentLegalEntityId) return;
  const targets = await invoiceStates(tx, sql`e.id in (${sql.join(a.plan.map((p) => sql`${p.invoiceEntryId}::uuid`), sql`, `)})`);
  const entityOf = new Map(targets.map((t) => [t.id, t.legalEntityId]));
  const rows = a.plan.filter((p) => entityOf.get(p.invoiceEntryId) && entityOf.get(p.invoiceEntryId) !== a.paymentLegalEntityId)
    .map((p) => ({ payerLegalEntityId: a.paymentLegalEntityId as Id, debtorLegalEntityId: entityOf.get(p.invoiceEntryId) as Id, amountDelta: p.amount, sourceEntryId: a.paymentEntryId, createdAt: a.at }));
  if (rows.length > 0) await tx.insert(interEntityDebts).values(rows);
}

/**
 * Накладная стала меньше уже распределённого на неё (исправление приёмки, ревью 17): лишнее снимается с распределений, новые платежи первыми,
 * и возвращается в свободный кредит поставщика — деньги заплачены, и они гасят следующие накладные, а не теряются. Платёж другого ИП
 * в той же доле гасит и внутренний долг между ИП. Возвращает снятую сумму.
 */
export async function releaseOverAllocated(tx: Tx, a: { invoiceEntryId: Id; at: Date }): Promise<Money> {
  const [inv] = await invoiceStates(tx, sql`e.id = ${a.invoiceEntryId}::uuid`);
  if (!inv || inv.paid <= inv.amount) return 0;
  let excess = inv.paid - Math.max(inv.amount, 0);
  const net = (await tx.execute(sql`select al.payment_entry_id, sum(al.amount) as amount, p.legal_entity_id from debt_allocations al
    join supplier_debt_entries p on p.id = al.payment_entry_id where al.invoice_entry_id = ${a.invoiceEntryId}::uuid
    group by al.payment_entry_id, p.legal_entity_id having sum(al.amount) > 0 order by max(al.created_at) desc, al.payment_entry_id desc`)) as unknown as Rows;
  const released = excess;
  for (const row of net.rows) {
    if (excess <= 0) break;
    const part = Math.min(num(row.amount), excess);
    const paymentId = row.payment_entry_id as Id;
    await tx.insert(debtAllocations).values({ paymentEntryId: paymentId, invoiceEntryId: a.invoiceEntryId, amount: -part, createdAt: a.at });
    const payerEntity = (row.legal_entity_id as Id) ?? null;
    if (payerEntity && inv.legalEntityId && payerEntity !== inv.legalEntityId) {
      await tx.insert(interEntityDebts).values({ payerLegalEntityId: payerEntity, debtorLegalEntityId: inv.legalEntityId, amountDelta: -part, sourceEntryId: paymentId, createdAt: a.at });
    }
    excess -= part;
  }
  return released - excess;
}

/** Новая накладная берёт свободный кредит поставщика (предоплату, претензию, возврат) — старые первыми; погашенная предоплата закрывает тревогу. */
export async function applyFreeCredits(tx: Tx, a: { invoiceEntryId: Id; at: Date }): Promise<void> {
  const [inv] = await invoiceStates(tx, sql`e.id = ${a.invoiceEntryId}::uuid`);
  if (!inv) return;
  let remaining = inv.remaining;
  for (const credit of await freeCredits(tx, inv.supplierId)) {
    if (remaining <= 0) break;
    if (!paysInvoiceOf(inv.legalEntityId, credit.legalEntityId) && credit.kind !== 'claim' && credit.kind !== 'return') continue;
    const part = Math.min(credit.free, remaining);
    await tx.insert(debtAllocations).values({ paymentEntryId: credit.id, invoiceEntryId: inv.id, amount: part, createdAt: a.at });
    remaining -= part;
    if (credit.kind === 'prepayment' && part === credit.free) await autoClose(tx, { dedupeKey: `prepayment_open:${credit.id}`, reasonKey: 'debts.alert.prepaymentClosed', at: a.at });
  }
}

/** Отменить накладные-записи источника (правка и отмена закупки, правка смены): поправка на минус остаток и возврат распределений в кредит. */
export async function reverseBySource(tx: Tx, a: { sourceKind: SupplierDebtSource; sourceIds: string[]; revision?: number; at: Date; userId?: Id | null }): Promise<void> {
  if (a.sourceIds.length === 0) return;
  const rev = a.revision === undefined ? sql`true` : sql`e.revision = ${a.revision}`;
  const ids = sql.join(a.sourceIds.map((s) => sql`${s}`), sql`, `);
  const found = await invoiceStates(tx, sql`e.source_kind = ${a.sourceKind} and e.source_id in (${ids}) and ${rev}`);
  for (const inv of found) {
    if (inv.amount !== 0) await addEntry(tx, { supplierId: inv.supplierId, legalEntityId: inv.legalEntityId, locationId: inv.locationId, kind: 'correction', amountDelta: -inv.amount,
      documentId: inv.documentId, sourceKind: a.sourceKind, sourceId: reversalSourceId(inv.id), invoiceEntryId: inv.id, at: a.at, userId: a.userId });
    const paid = (await tx.execute(sql`select payment_entry_id, sum(amount) as amount from debt_allocations where invoice_entry_id = ${inv.id}::uuid group by payment_entry_id having sum(amount) <> 0`)) as unknown as Rows;
    const back = paid.rows.map((r) => ({ paymentEntryId: r.payment_entry_id as Id, invoiceEntryId: inv.id, amount: -num(r.amount), createdAt: a.at }));
    if (back.length > 0) await tx.insert(debtAllocations).values(back);
  }
}

/**
 * Явный план оплаты, переживший время: между шагами утверждения накладная могла быть оплачена или уменьшиться (ревью 17). Решение уже принято и не откатывается:
 * каждая строка урезается до текущего остатка, недостающее раскладывается на старые накладные того же ИП, остаток уйдёт в предоплату.
 */
export async function reconcileAllocations(tx: Tx, a: { supplierId: Id; legalEntityId: Id | null; amount: Money; explicit?: Allocation[] | null }): Promise<Allocation[] | null> {
  if (!a.explicit || a.explicit.length === 0) return null;
  const open = (await invoiceStates(tx, sql`e.supplier_id = ${a.supplierId}::uuid`)).filter((i) => i.remaining > 0);
  const left = new Map(open.map((i) => [i.id, i.remaining]));
  const plan = new Map<Id, Money>();
  let rest = a.amount;
  const take = (id: Id, want: Money) => {
    const part = Math.min(want, left.get(id) ?? 0, rest);
    if (part <= 0) return;
    plan.set(id, (plan.get(id) ?? 0) + part);
    left.set(id, (left.get(id) ?? 0) - part);
    rest -= part;
  };
  for (const x of a.explicit) take(x.invoiceEntryId, x.amount);
  for (const inv of open) if (paysInvoiceOf(inv.legalEntityId, a.legalEntityId)) take(inv.id, rest);
  return [...plan].map(([invoiceEntryId, amount]) => ({ invoiceEntryId, amount }));
}

/** Откат оплаты по источнику (отмена оплаченной заявки или выдачи поставщику): распределения возвращаются в долг по накладным, кредит и внутренний долг гасятся. Повтор ничего не пишет. */
export async function reversePaymentBySource(tx: Tx, a: { sourceKind: SupplierDebtSource; sourceId: string; at: Date; userId?: Id | null }): Promise<number> {
  const found = (await tx.execute(sql`select id, supplier_id, legal_entity_id, kind, amount_delta from supplier_debt_entries
    where kind in ('payment','prepayment') and source_kind = ${a.sourceKind} and source_id = ${a.sourceId} order by created_at, id`)) as unknown as Rows;
  let reversed = 0;
  for (const p of found.rows) {
    const paymentId = p.id as Id;
    const correction = await addEntry(tx, { supplierId: p.supplier_id as Id, legalEntityId: (p.legal_entity_id as Id) ?? null, kind: 'correction', amountDelta: -num(p.amount_delta),
      invoiceEntryId: paymentId, sourceKind: a.sourceKind, sourceId: reversalSourceId(paymentId), at: a.at, userId: a.userId });
    if (!correction.created) continue;
    reversed += 1;
    const allocated = (await tx.execute(sql`select invoice_entry_id, sum(amount) as amount from debt_allocations where payment_entry_id = ${paymentId}::uuid group by invoice_entry_id having sum(amount) <> 0`)) as unknown as Rows;
    const back = allocated.rows.map((r) => ({ paymentEntryId: paymentId, invoiceEntryId: r.invoice_entry_id as Id, amount: -num(r.amount), createdAt: a.at }));
    if (back.length > 0) await tx.insert(debtAllocations).values(back);
    const inter = (await tx.execute(sql`select payer_legal_entity_id, debtor_legal_entity_id, sum(amount_delta) as amount from inter_entity_debts where source_entry_id = ${paymentId}::uuid group by 1, 2 having sum(amount_delta) <> 0`)) as unknown as Rows;
    const undo = inter.rows.map((r) => ({ payerLegalEntityId: r.payer_legal_entity_id as Id, debtorLegalEntityId: r.debtor_legal_entity_id as Id, amountDelta: -num(r.amount), sourceEntryId: paymentId, createdAt: a.at }));
    if (undo.length > 0) await tx.insert(interEntityDebts).values(undo);
    if (p.kind === 'prepayment') await autoClose(tx, { dedupeKey: `prepayment_open:${paymentId}`, reasonKey: 'debts.alert.prepaymentClosed', at: a.at });
  }
  return reversed;
}
