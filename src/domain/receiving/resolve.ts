// Решение админа по расхождению (§9): только метка, остаток не меняется; сравнение для экрана результата.
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { discrepancies, documents } from '@/db/schema';
import { recordSupplierClaim } from '@/domain/payables/debts/internal';
import { addEmployeeDebtInternal } from '@/domain/payroll';
import type { AlertView } from '@/domain/alerts';
import { catchFailure, DomainFailure, fail } from '@/domain/ledger';
import { ok, recordEntityEvent, validationError, withTx, type Result, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { toLocationOf } from '@/domain/ledger/access';
import { AWAITING, type DocRow, latestReceiptFor, mustDoc } from './queries';
import { assertReasonsComplete } from './reasons';
import { comparisonOf } from './reconcile';
import { uuid } from './schemas';
import type { Comparison, DiscrepancyResolution } from './types';

/** Внутренняя: зовётся из обработчика тревоги в её транзакции. */
export async function resolveDiscrepancy(tx: Tx, ctx: Ctx, args: { discrepancyId: Id; resolution: DiscrepancyResolution; employeeUserId: Id | null;
  comment: string | null }): Promise<void> {
  const [d] = await tx.select().from(discrepancies).where(eq(discrepancies.id, args.discrepancyId)).for('update');
  if (!d) fail('NOT_FOUND');
  if (d.status !== 'open') fail('CONFLICT', 'receiving.err.discrepancyClosed', { status: d.status });
  await assertReasonsComplete(tx, ctx, d);
  await tx.update(discrepancies).set({ status: 'resolved', resolution: args.resolution, employeeUserId: args.employeeUserId, comment: args.comment,
    resolvedBy: ctx.actor.userId, resolvedAt: ctx.now }).where(eq(discrepancies.id, d.id));
  await recordEntityEvent(tx, ctx, { entity: 'discrepancy', entityId: d.id, kind: 'resolved', fromStatus: 'open', toStatus: 'resolved',
    reason: args.comment, data: { resolution: args.resolution, employeeUserId: args.employeeUserId } });
}

const RESOLUTION_BY_ACTION: Record<string, DiscrepancyResolution> = { supplier_claim: 'supplier_claim', purchaser_fault: 'employee_fault',
  sender_fault: 'employee_fault', write_off: 'write_off', accept_surplus: 'accept_surplus', accepted: 'accepted' };

/** Обработчик кнопок receipt_discrepancy: открытое расхождение входящего документа тревоги получает метку. */
export async function onDiscrepancyAction(tx: Tx, ctx: Ctx, alert: AlertView, actionId: string,
  input: { comment: string | null; employeeUserId: Id | null }): Promise<void> {
  const resolution = RESOLUTION_BY_ACTION[actionId];
  if (!resolution || !alert.document) return;
  const [d] = await tx.select({ id: discrepancies.id }).from(discrepancies)
    .where(and(eq(discrepancies.incomingDocumentId, alert.document.id), eq(discrepancies.status, 'open'))).orderBy(desc(discrepancies.createdAt)).limit(1);
  if (!d) return;
  const employee = resolution === 'employee_fault' ? (input.employeeUserId ?? alert.responsible?.userId ?? null) : null;
  await resolveDiscrepancy(tx, ctx, { discrepancyId: d.id, resolution, employeeUserId: employee, comment: input.comment });
  await moveShortageMoney(tx, ctx, { discrepancyId: d.id, resolution, employeeUserId: employee });
}

/** «Претензия поставщику» уменьшает долг по накладной, «вина закупщика / отправителя» — долг сотрудника (M-47). Недостача без суммы — только метка, как в первом круге. */
async function moveShortageMoney(tx: Tx, ctx: Ctx, a: { discrepancyId: Id; resolution: DiscrepancyResolution; employeeUserId: Id | null }): Promise<void> {
  if (a.resolution !== 'supplier_claim' && a.resolution !== 'employee_fault') return;
  const [d] = await tx.select({ amount: discrepancies.shortageValue, incoming: discrepancies.incomingDocumentId }).from(discrepancies).where(eq(discrepancies.id, a.discrepancyId));
  const amount = Number(d?.amount ?? 0);
  if (!d || amount <= 0) return;
  if (a.resolution === 'supplier_claim') {
    const [incoming] = d.incoming ? await tx.select({ supplierId: documents.supplierId }).from(documents).where(eq(documents.id, d.incoming)) : [];
    if (incoming?.supplierId) await recordSupplierClaim(tx, ctx, { discrepancyId: a.discrepancyId, supplierId: incoming.supplierId, amount });
    return;
  }
  if (!a.employeeUserId) return;
  try {
    await addEmployeeDebtInternal(tx, ctx, { userId: a.employeeUserId, kind: 'goods_fault', amount, source: { discrepancyId: a.discrepancyId } });
  } catch (e) {
    if (e instanceof DomainFailure && e.error.code === 'NOT_FOUND') fail('VALIDATION', 'debts.err.createEmployeeCard');
    throw e;
  }
}

/** Сравнение видят админ, автор входящего и люди точки приёмки. */
const seesComparison = (ctx: Ctx, incoming: DocRow, receiptLocationId: Id | null) => ctx.actor.role === 'admin'
  || ctx.actor.userId === incoming.authorUserId || (Boolean(ctx.actor.locationId) && ctx.actor.locationId === receiptLocationId);

/** Команда: сравнение приёмки; суммы — только админу и закупщику. Видят админ, автор входящего и люди точки приёмки. */
export async function getComparison(ctx: Ctx, input: { receiptId: Id }): Promise<Result<Comparison>> {
  const parsed = z.object({ receiptId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const receipt = await mustDoc(tx, parsed.data.receiptId);
    if (receipt.type !== 'receipt' || !receipt.sourceDocumentId) fail('NOT_FOUND');
    const incoming = await mustDoc(tx, receipt.sourceDocumentId);
    if (!seesComparison(ctx, incoming, receipt.locationId)) fail('FORBIDDEN');
    if (receipt.status === 'awaiting_invoice') fail('CONFLICT', 'receiving.err.invoiceFirst', { status: receipt.status });
    return ok(await comparisonOf(tx, ctx, receipt));
  }));
}

/**
 * Команда (история 31, R05.9): сравнение по входящему документу — по его последней действующей приёмке.
 * null — ещё не принят или ждёт накладную. Доступ — как у getComparison.
 */
export async function getIncomingComparison(ctx: Ctx, input: { documentId: Id }): Promise<Result<Comparison | null>> {
  const parsed = z.object({ documentId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const incoming = await mustDoc(tx, parsed.data.documentId);
    if (incoming.type !== 'purchase' && incoming.type !== 'transfer') fail('NOT_FOUND');
    const receipt = await latestReceiptFor(tx, incoming.id);
    if (!seesComparison(ctx, incoming, receipt?.locationId ?? toLocationOf(incoming))) fail('FORBIDDEN');
    if (!receipt || AWAITING.includes(incoming.status) || receipt.status === 'awaiting_invoice') return ok(null);
    return ok(await comparisonOf(tx, ctx, receipt));
  }));
}
