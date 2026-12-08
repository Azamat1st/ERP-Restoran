// Внутренние входы долгов поставщикам: зовутся в транзакции закупки, приёмки, смены и возврата. Прав не проверяют.
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { discrepancies, documentLines, documents, shiftLines, supplierDebtEntries } from '@/db/schema';
import { fail } from '@/domain/ledger/failure';
import { businessDateOf } from '@/domain/money';
import { getValuationPrice } from '@/domain/purchasing/prices';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money, SysCtx } from '@/domain/platform/types';
import { addEntry, applyFreeCredits, invoiceStates, lockSupplier, planAllocation, releaseOverAllocated, reversalSourceId, reverseBySource, writeAllocations, type Allocation } from './ledger';

const userOf = (ctx: Ctx | SysCtx): Id | null => ('actor' in ctx ? ctx.actor.userId : null);

async function dueDateFor(tx: Tx, businessDate: string, days: number | null): Promise<string | null> {
  if (days === null) return null;
  const res = (await tx.execute(sql`select (${businessDate}::date + ${days}::int)::text as d`)) as unknown as { rows: { d: string }[] };
  return res.rows[0].d;
}

/** Срок, поставленный вручную или по бумажной накладной на прежние ревизии закупки: исправление закупки его не теряет (R37). */
async function carriedDueDate(tx: Tx, documentId: Id): Promise<string | null> {
  const res = (await tx.execute(sql`select c.due_date::text as d from supplier_debt_entries c join supplier_debt_entries e on e.id = c.invoice_entry_id
    where e.kind = 'invoice' and e.document_id = ${documentId}::uuid and c.kind = 'correction' and c.due_date is not null
    order by c.created_at desc, c.id desc limit 1`)) as unknown as { rows: { d: string }[] };
  return res.rows[0]?.d ?? null;
}

type PurchaseInvoiceArgs = { documentId: Id; revision: number; supplierId: Id; legalEntityId: Id | null; amount: Money; locationId: Id; invoiceNumber?: string | null };

/** Накладная-запись версии закупки «Долг»: срок — перенесённый с прежних версий или по отсрочке поставщика; новая берёт свободный кредит. Повтор версии — прежняя запись. */
async function openPurchaseInvoice(tx: Tx, ctx: Ctx | SysCtx, s: PurchaseInvoiceArgs): Promise<{ id: Id; created: boolean }> {
  const supplier = await lockSupplier(tx, s.supplierId);
  const businessDate = await businessDateOf(tx, ctx.now);
  const entry = await addEntry(tx, { supplierId: s.supplierId, legalEntityId: s.legalEntityId ?? supplier.defaultLegalEntityId, locationId: s.locationId, kind: 'invoice',
    amountDelta: s.amount, documentId: s.documentId, sourceKind: 'purchase', sourceId: s.documentId, revision: s.revision, invoiceNumber: s.invoiceNumber ?? null,
    dueDate: (await carriedDueDate(tx, s.documentId)) ?? (await dueDateFor(tx, businessDate, supplier.paymentDelayDays)),
    at: ctx.now, userId: userOf(ctx), businessDate });
  if (entry.created) await applyFreeCredits(tx, { invoiceEntryId: entry.id, at: ctx.now });
  return entry;
}

/**
 * Бумажная накладная, внесённая на прежние версии закупки: последняя поправка `receipt` называет приёмку, сумма — её последняя внесённая накладная
 * (`receipt_invoices`, правило `correctInvoiceTotal`: последняя ревизия). Накладная без суммы (`null`) бумажной суммы не несёт. Исправление закупки её не теряет (ревью 16).
 */
async function carriedPaperInvoice(tx: Tx, documentId: Id): Promise<{ total: Money; number: string | null } | null> {
  const res = (await tx.execute(sql`select ri.invoice_total::float8 as total, c.invoice_number as number from supplier_debt_entries c
    join supplier_debt_entries e on e.id = c.invoice_entry_id
    cross join lateral (select r.invoice_total from receipt_invoices r where r.receipt_id::text = c.source_id order by r.revision desc, r.created_at desc limit 1) ri
    where e.kind = 'invoice' and e.document_id = ${documentId}::uuid and c.kind = 'correction' and c.source_kind = 'receipt'
    order by c.created_at desc, c.id desc limit 1`)) as unknown as { rows: { total: number | null; number: string | null }[] };
  const row = res.rows[0];
  return row && row.total !== null ? { total: Number(row.total), number: row.number } : null;
}

/**
 * Закупка «Долг»: накладная-запись на сумму закупки; срок — отсрочка поставщика. Способ NULL (старые закупки) и «подотчёт» долга не заводят.
 * После приёмки с бумажной суммой новая версия заводит накладную на бумажную сумму с тем же номером — так же, как переносится срок.
 */
export async function recordPurchaseDebt(tx: Tx, ctx: Ctx, s: Omit<PurchaseInvoiceArgs, 'invoiceNumber'>): Promise<void> {
  const paper = await carriedPaperInvoice(tx, s.documentId);
  const amount = paper?.total ?? s.amount;
  if (amount <= 0) return;
  await openPurchaseInvoice(tx, ctx, { ...s, amount, invoiceNumber: paper?.number ?? null });
}

/** Накладная-запись развёрнута правкой или отменой источника: у неё есть поправка-разворот (её пишет `reverseBySource`). */
async function isReversed(tx: Tx, invoiceEntryId: Id): Promise<boolean> {
  const res = (await tx.execute(sql`select 1 from supplier_debt_entries where kind = 'correction' and invoice_entry_id = ${invoiceEntryId}::uuid
    and source_id = ${reversalSourceId(invoiceEntryId)} limit 1`)) as unknown as { rows: unknown[] };
  return res.rows.length > 0;
}

type PurchaseHead = { method: string | null; status: string; revision: number; supplierId: Id | null; legalEntityId: Id | null; locationId: Id };

/**
 * Накладная-запись, на которую ложится бумажная накладная приёмки: последняя неразвёрнутая. У закупки «Долг» без неё (сумма версии 0 — заказ без цен)
 * бумажная сумма заводит накладную текущей версии на эту сумму (ревью 16). Развёрнутую накладную текущей версии (отмена) не воскрешаем.
 */
async function paperInvoiceTarget(tx: Tx, sys: Ctx | SysCtx, documentId: Id, purchase: PurchaseHead, invoiceTotal: Money | null) {
  const [head] = await tx.select().from(supplierDebtEntries).where(and(eq(supplierDebtEntries.sourceKind, 'purchase'), eq(supplierDebtEntries.sourceId, documentId),
    eq(supplierDebtEntries.kind, 'invoice'))).orderBy(desc(supplierDebtEntries.revision)).limit(1);
  if (head && !(await isReversed(tx, head.id))) return head;
  if (purchase.method !== 'debt' || purchase.status === 'cancelled' || !purchase.supplierId || invoiceTotal === null || invoiceTotal <= 0) return null;
  if (head && head.revision >= purchase.revision) return null;
  const entry = await openPurchaseInvoice(tx, sys, { documentId, revision: purchase.revision, supplierId: purchase.supplierId, legalEntityId: purchase.legalEntityId,
    amount: invoiceTotal, locationId: purchase.locationId });
  const [created] = await tx.select().from(supplierDebtEntries).where(eq(supplierDebtEntries.id, entry.id));
  return created;
}

/** Откат долга прошлой версии закупки (правка и отмена). */
export async function reversePurchaseDebt(tx: Tx, ctx: Ctx, a: { documentId: Id; revision: number }): Promise<void> {
  await reverseBySource(tx, { sourceKind: 'purchase', sourceIds: [a.documentId], revision: a.revision, at: ctx.now, userId: userOf(ctx) });
}

/**
 * Накладная приёмки заказа: бумажная сумма заменяет сумму закупки — поправкой на разницу; номер и срок ложатся на ту же накладную.
 * Закупки «Долг» нет (оплачено подотчётом) — долга не возникает. Закупку перевели на «Подотчёт» или отменили — её накладная развёрнута
 * (`reverseBySource`), и поправка «бумага − 0» воскресила бы долг: такую накладную не трогаем (ревью 14). У заказа «Долг» без цен накладной нет —
 * бумажная сумма заводит её на себя (`paperInvoiceTarget`, ревью 16).
 */
export async function recordSupplierInvoice(tx: Tx, sys: Ctx | SysCtx, a: { receiptId: Id; invoiceTotal: Money | null; invoiceNumber?: string | null; dueDate?: string | null;
  /** Версия приёмки, в которой накладная внесена или исправлена: каждая версия — своя поправка (ключ записи), повтор той же версии — прежняя запись. */
  revision?: number }): Promise<void> {
  const [receipt] = await tx.select({ source: documents.sourceDocumentId }).from(documents).where(eq(documents.id, a.receiptId));
  if (!receipt?.source) return;
  const [purchase] = await tx.select({ method: documents.paymentMethod, status: documents.status, revision: documents.currentRevision, supplierId: documents.supplierId,
    legalEntityId: documents.paymentLegalEntityId, locationId: documents.locationId }).from(documents).where(eq(documents.id, receipt.source));
  if (!purchase || purchase.method === 'advance') return;
  const head = await paperInvoiceTarget(tx, sys, receipt.source, purchase, a.invoiceTotal);
  if (!head) return;
  await lockSupplier(tx, head.supplierId);
  const [state] = await invoiceStates(tx, sql`e.id = ${head.id}::uuid`);
  const delta = a.invoiceTotal === null ? 0 : a.invoiceTotal - state.amount;
  const added = await addEntry(tx, { supplierId: head.supplierId, legalEntityId: head.legalEntityId, locationId: head.locationId, kind: 'correction', amountDelta: delta,
    documentId: head.documentId, sourceKind: 'receipt', sourceId: a.receiptId, revision: a.revision, invoiceEntryId: head.id, invoiceNumber: a.invoiceNumber ?? null,
    dueDate: a.dueDate ?? null, at: sys.now, userId: userOf(sys) });
  if (!added.created) return;
  if (delta > 0) await applyFreeCredits(tx, { invoiceEntryId: head.id, at: sys.now });
  if (delta < 0) await releaseOverAllocated(tx, { invoiceEntryId: head.id, at: sys.now });
}

/** Расход «в долг» из смены: накладная-запись по поставщику в точке смены. */
export async function recordExpenseOnCredit(tx: Tx, ctx: Ctx, a: { shiftLineId: Id; supplierId: Id; amount: Money; articleId: Id | null; locationId: Id; legalEntityId: Id | null }): Promise<void> {
  if (a.amount <= 0) return;
  const supplier = await lockSupplier(tx, a.supplierId);
  const businessDate = await businessDateOf(tx, ctx.now);
  const entry = await addEntry(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId ?? supplier.defaultLegalEntityId, locationId: a.locationId, kind: 'expense_on_credit',
    amountDelta: a.amount, sourceKind: 'shift_line', sourceId: a.shiftLineId, dueDate: await dueDateFor(tx, businessDate, supplier.paymentDelayDays), at: ctx.now, userId: userOf(ctx), businessDate });
  if (entry.created) await applyFreeCredits(tx, { invoiceEntryId: entry.id, at: ctx.now });
}

/** Откат расходов «в долг» прошлой ревизии смены. */
export async function reverseExpensesOnCredit(tx: Tx, ctx: Ctx, shiftLineIds: Id[]): Promise<void> {
  await reverseBySource(tx, { sourceKind: 'shift_line', sourceIds: shiftLineIds, at: ctx.now, userId: userOf(ctx) });
}

/** Сдача смены: долги прошлых ревизий откатываются, строки «в долг» новой ревизии заводят расходы по поставщикам (одна строка вызова в `cash`). */
export async function syncShiftExpensesOnCredit(tx: Tx, ctx: Ctx, a: { shiftId: Id; revision: number; locationId: Id;
  lines: { id: Id; kind: string; paidBy?: string; supplierId?: Id | null; amount: Money; articleId?: Id | null; legalEntityId: Id | null }[] }): Promise<void> {
  const prior = await tx.select({ id: shiftLines.id }).from(shiftLines).where(and(eq(shiftLines.shiftId, a.shiftId), lt(shiftLines.revision, a.revision), eq(shiftLines.paidBy, 'debt')));
  await reverseExpensesOnCredit(tx, ctx, prior.map((r) => r.id));
  // Книги поставщиков — по возрастанию id, а не в порядке строк формы (порядок блокировок): две смены с одними и теми же поставщиками
  // в разном порядке строк иначе ждут друг друга накрест (40P01).
  const supplierIds = a.lines.flatMap((l) => (l.kind === 'expense' && l.paidBy === 'debt' && l.supplierId ? [l.supplierId] : []));
  for (const supplierId of [...new Set(supplierIds)].sort()) await lockSupplier(tx, supplierId);
  for (const l of a.lines) {
    if (l.kind === 'expense' && l.paidBy === 'debt' && l.supplierId) {
      await recordExpenseOnCredit(tx, ctx, { shiftLineId: l.id, supplierId: l.supplierId, amount: l.amount, articleId: l.articleId ?? null, locationId: a.locationId, legalEntityId: l.legalEntityId });
    }
  }
}

/** Кредит поставщика (претензия, возврат): гасит накладные источника первыми, остаток — свободный кредит под следующие накладные. */
async function recordCredit(tx: Tx, ctx: Ctx, a: { kind: 'claim' | 'return'; supplierId: Id; amount: Money; sourceKind: 'discrepancy' | 'supplier_return'; sourceId: Id;
  documentId: Id | null; locationId: Id | null }): Promise<{ entryId: Id; created: boolean }> {
  if (!Number.isSafeInteger(a.amount) || a.amount <= 0) fail('VALIDATION', 'debts.err.amount');
  await lockSupplier(tx, a.supplierId);
  const preferred = a.documentId ? (await invoiceStates(tx, sql`e.document_id = ${a.documentId}::uuid`))[0] : undefined;
  const entry = await addEntry(tx, { supplierId: a.supplierId, legalEntityId: preferred?.legalEntityId ?? null, locationId: a.locationId, kind: a.kind, amountDelta: -a.amount,
    documentId: a.documentId, sourceKind: a.sourceKind, sourceId: a.sourceId, at: ctx.now, userId: userOf(ctx) });
  if (!entry.created) return { entryId: entry.id, created: false };
  const plan: Allocation[] = await planAllocation(tx, { supplierId: a.supplierId, legalEntityId: null, amount: a.amount, anyEntity: true, preferDocumentId: a.documentId });
  await writeAllocations(tx, { paymentEntryId: entry.id, paymentLegalEntityId: null, plan, at: ctx.now });
  return { entryId: entry.id, created: true };
}

/** «Претензия поставщику» в тревоге приёмки: сумма недостачи уменьшает долг по накладной этой закупки. Нет суммы — VALIDATION. */
export async function recordSupplierClaim(tx: Tx, ctx: Ctx, a: { discrepancyId: Id; supplierId: Id; amount: Money }): Promise<{ entryId: Id; created: boolean }> {
  const [d] = await tx.select({ incoming: discrepancies.incomingDocumentId, locationId: discrepancies.locationId }).from(discrepancies).where(eq(discrepancies.id, a.discrepancyId));
  if (!d) fail('NOT_FOUND');
  return recordCredit(tx, ctx, { kind: 'claim', supplierId: a.supplierId, amount: a.amount, sourceKind: 'discrepancy', sourceId: a.discrepancyId, documentId: d.incoming, locationId: d.locationId });
}

/** Возврат поставщику: стоимость возвращённого уменьшает долг по накладной исходной закупки (если указана), иначе — по старым. */
export async function recordSupplierReturn(tx: Tx, ctx: Ctx, a: { documentId: Id; amount?: Money }): Promise<void> {
  const amount = a.amount ?? (await returnedValue(tx, ctx, a.documentId));
  if (amount <= 0) return;
  const [doc] = await tx.select({ supplierId: documents.supplierId, locationId: documents.locationId, source: documents.sourceDocumentId }).from(documents).where(eq(documents.id, a.documentId));
  if (!doc?.supplierId) return;
  await recordCredit(tx, ctx, { kind: 'return', supplierId: doc.supplierId, amount, sourceKind: 'supplier_return', sourceId: a.documentId, documentId: doc.source, locationId: doc.locationId });
}

/** Стоимость возврата: цена строки, а без неё — цена оценки товара на момент возврата. */
async function returnedValue(tx: Tx, ctx: Ctx, documentId: Id): Promise<Money> {
  const [doc] = await tx.select({ revision: documents.currentRevision }).from(documents).where(eq(documents.id, documentId));
  const lines = await tx.select({ productId: documentLines.productId, qty: documentLines.qty, price: documentLines.pricePerUnit }).from(documentLines)
    .where(and(eq(documentLines.documentId, documentId), eq(documentLines.revision, doc.revision)));
  let total = 0;
  for (const l of lines) total += Math.round(Number(l.qty) * (l.price ?? (await getValuationPrice(tx, { productId: l.productId, at: ctx.now })) ?? 0));
  return total;
}
