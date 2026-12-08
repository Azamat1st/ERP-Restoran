// Оплата долга поставщику через денежный документ: из главной кассы (с утверждением выдачи) и из подотчёта закупщика.
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { approvals, moneyDocs, suppliers, users } from '@/db/schema';
import { settleMainCashIssue } from '@/domain/cash/transfers/mainCash';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { createMoneyDoc, ensurePlace, requireApproval, transitionMoneyDoc } from '@/domain/money';
import { getSettings } from '@/domain/catalog';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { advancePlace } from '../advances/balance';
import { linkAdvance, openAdvanceOf } from '../advances/links';
import { invoiceStates, lockSupplier, type Allocation } from './ledger';
import { applyPayment, type PaymentResult } from './pay';

const uuid = z.uuid('errors.field.invalid');
const key = z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid');
const kopecks = z.number('errors.field.invalid').int('errors.field.invalid').min(1, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
const allocationsSchema = z.array(z.object({ invoiceEntryId: uuid, amount: kopecks })).max(200).optional();

const paySchema = z.object({ idempotencyKey: key, supplierId: uuid, legalEntityId: uuid, amount: kopecks, allocations: allocationsSchema,
  /** Фото подписанной накладной: без него оплата из кассы не принимается (M-32). */
  invoiceFileId: uuid.nullish() });
export type PayFromCashInput = z.input<typeof paySchema>;
export type DebtPaymentResult = PaymentResult & { docId: Id; status: string };

const EMPTY: Omit<PaymentResult, 'replayed'> = { paymentEntryId: null, prepaymentEntryId: null, allocated: 0, prepayment: 0 };

/** Оплата поставщику наличными из главной кассы: ниже порога шаг гл. бухгалтера, выше — ещё учредитель. До утверждения нет ни движения денег, ни распределения. */
export async function paySupplierFromMainCash(ctx: Ctx, input: PayFromCashInput): Promise<Result<DebtPaymentResult>> {
  const parsed = paySchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'debts.pay')) return err('FORBIDDEN');
  const invoiceFileId = a.invoiceFileId;
  if (!invoiceFileId) return err('VALIDATION', 'debts.err.invoicePhotoRequired');
  return catchFailure(() => withTx(async (tx) => {
    // Поставщик здесь только читается (имя в документ): его книгу блокирует `applyPayment` — после места денег (порядок блокировок). Взятая заранее,
    // она встречалась накрест с «проверил» по прежней оплате тому же поставщику (главная касса → поставщик) — 40P01.
    const [supplier] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, a.supplierId));
    if (!supplier) fail('NOT_FOUND', 'debts.err.supplierNotFound');
    const from = await ensurePlace(tx, { kind: 'main_cash' }, ctx.now);
    const doc = await createMoneyDoc(tx, ctx, { type: 'main_cash_issue', status: 'awaiting_approval', flow: 'debt_payment', fromPlaceId: from, amount: a.amount,
      legalEntityId: a.legalEntityId, counterparty: supplier.name, reason: 'supplier_debt', idempotencyKey: a.idempotencyKey,
      photos: [{ fileId: invoiceFileId, role: 'signed_invoice' }] });
    if (doc.replayed) {
      const [row] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, doc.id));
      const paid = row.status === 'done' ? await applyDebtPaymentOfDoc(tx, ctx, doc.id) : null;
      return ok<DebtPaymentResult>({ ...(paid ?? { ...EMPTY, replayed: true }), replayed: true, docId: doc.id, status: row.status });
    }
    await requireApproval(tx, ctx, { subject: 'main_cash_issue', subjectId: doc.id, amount: a.amount, founderMin: (await getSettings()).thresholds.mainCashIssueApprovalMin,
      data: { purpose: 'supplier_debt', supplierId: a.supplierId, allocations: a.allocations ?? null } });
    const status = await settleMainCashIssue(tx, ctx, doc.id);
    const paid = status === 'done' ? await applyDebtPaymentOfDoc(tx, ctx, doc.id) : null;
    return ok<DebtPaymentResult>({ ...(paid ?? { ...EMPTY, replayed: false }), replayed: false, docId: doc.id, status });
  }));
}

/**
 * Внутренняя: выдача из главной кассы завершена (все шаги пройдены, движение проведено) — применить оплату долга по документу.
 * Не оплата долга — ничего не делает; повтор источника ничего не пишет. Поставщик и распределение лежат в данных предложения.
 */
export async function applyDebtPaymentOfDoc(tx: Tx, ctx: Ctx, docId: Id): Promise<PaymentResult | null> {
  const [doc] = await tx.select({ flow: moneyDocs.flow, amount: moneyDocs.amount, legalEntityId: moneyDocs.legalEntityId }).from(moneyDocs).where(eq(moneyDocs.id, docId));
  if (!doc || doc.flow !== 'debt_payment') return null;
  const [request] = await tx.select({ data: approvals.data }).from(approvals)
    .where(and(eq(approvals.subject, 'main_cash_issue'), eq(approvals.subjectId, docId), eq(approvals.kind, 'request')));
  const data = request?.data as { supplierId?: Id; allocations?: Allocation[] | null } | null;
  if (!data?.supplierId) return null;
  return applyPayment(tx, { supplierId: data.supplierId, legalEntityId: doc.legalEntityId, amount: doc.amount, sourceKind: 'money_doc', sourceId: docId,
    allocations: data.allocations ?? null, at: ctx.now, userId: ctx.actor.userId, settled: true });
}

const advanceSchema = z.object({ idempotencyKey: key, purchaserUserId: uuid, supplierId: uuid, legalEntityId: uuid, amount: kopecks,
  /** Явный список накладных; без него — старые первыми. */
  invoiceIds: z.array(uuid).max(200).optional(), allocations: allocationsSchema });
export type PayFromAdvanceInput = z.input<typeof advanceSchema>;

/**
 * Гл. бухгалтер отмечает, что закупщик оплатил поставщику из своего подотчёта (M-46): подотчёт закупщика уменьшается движением `debt_payment`
 * (остаток может уйти в минус — компания должна закупщику), долг гасится тем же распределением, что и оплата из кассы.
 */
export async function paySupplierFromAdvance(ctx: Ctx, input: PayFromAdvanceInput): Promise<Result<DebtPaymentResult>> {
  const parsed = advanceSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'debts.pay')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const supplier = await lockSupplier(tx, a.supplierId);
    const [purchaser] = await tx.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, a.purchaserUserId));
    if (!purchaser || purchaser.role !== 'purchaser') return err('VALIDATION', 'debts.err.purchaserRequired');
    const allocations = a.allocations ?? (a.invoiceIds ? await allocateByInvoices(tx, a.supplierId, a.invoiceIds, a.amount) : null);
    const from = await advancePlace(tx, a.purchaserUserId, ctx.now);
    const doc = await createMoneyDoc(tx, ctx, { type: 'manager_expense', flow: 'debt_payment', fromPlaceId: from, amount: a.amount, legalEntityId: a.legalEntityId,
      counterparty: supplier.name, counterpartyUserId: a.purchaserUserId, reason: 'supplier_debt_advance', idempotencyKey: a.idempotencyKey });
    if (!doc.replayed) await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'done', allowOverdraft: true });
    const advanceId = doc.replayed ? null : await openAdvanceOf(tx, a.purchaserUserId);
    if (advanceId) await linkAdvance(tx, { advanceId, kind: 'supplier_payment', refId: doc.id, at: ctx.now });
    const paid = await applyPayment(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, sourceKind: 'money_doc', sourceId: doc.id,
      allocations: allocations as Allocation[] | null, at: ctx.now, userId: ctx.actor.userId });
    return ok<DebtPaymentResult>({ ...paid, replayed: doc.replayed, docId: doc.id, status: 'done' });
  }));
}

/** Список накладных без сумм: платёж идёт на них по порядку списка, каждой — не больше её остатка; лишнее уйдёт предоплатой. Чужая накладная — VALIDATION. */
async function allocateByInvoices(tx: Tx, supplierId: Id, ids: Id[], amount: Money): Promise<Allocation[]> {
  const open = new Map((await invoiceStates(tx, sql`e.supplier_id = ${supplierId}::uuid`)).map((i) => [i.id, i]));
  const plan: Allocation[] = [];
  let left = amount;
  for (const id of [...new Set(ids)]) {
    const inv = open.get(id);
    if (!inv) fail('VALIDATION', 'debts.err.allocation');
    const part = Math.min(left, inv.remaining);
    if (part <= 0) continue;
    plan.push({ invoiceEntryId: id, amount: part });
    left -= part;
  }
  return plan;
}
