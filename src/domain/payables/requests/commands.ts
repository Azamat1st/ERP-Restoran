// Заявки на оплату (M-49 – M-52): создание, двухшаговое утверждение (порог — из настроек), «отправлено в банк», оплата строкой выписки, отмена.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { paymentRequests, suppliers } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { approvalState, recordApproval, requireApproval } from '@/domain/money';
import { err, nextNumber, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { applyBankPayment } from '../debts/commands';
import { planAllocation, reversePaymentBySource } from '../debts/ledger';
import { releaseBankLine } from '@/domain/bank/release';
import type { PaymentRequestStatus } from './types';

const uuid = z.uuid('errors.field.invalid');
const key = z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid');
const kopecks = z.number('errors.field.invalid').int('errors.field.invalid').min(1, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
const text = (max: number) => z.string().trim().min(1, 'errors.field.required').max(max, 'errors.field.invalid');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');
const reason = z.string().trim().min(3, 'money.err.reasonShort').max(500, 'errors.field.invalid');

const createSchema = z.object({ idempotencyKey: key, supplierId: uuid.nullish(), payeeName: text(200).optional(), payeeInn: z.string().trim().max(20).nullish(), amount: kopecks,
  legalEntityId: uuid, locationId: uuid.nullish(), articleId: uuid.nullish(), purpose: text(500), dueDate: date, invoiceFileId: uuid.nullish(),
  allocations: z.array(z.object({ invoiceEntryId: uuid, amount: kopecks })).max(200).optional() });
export type CreatePaymentRequestInput = z.input<typeof createSchema>;

type StatusData = { status: PaymentRequestStatus };
type CreateData = { id: Id; number: string; status: PaymentRequestStatus; replayed: boolean };
const EDITABLE: readonly PaymentRequestStatus[] = ['submitted', 'checked', 'approved', 'returned'];
const setStatus = (tx: Tx, id: Id, status: PaymentRequestStatus, patch: Partial<typeof paymentRequests.$inferInsert> = {}) =>
  tx.update(paymentRequests).set({ status, ...patch }).where(eq(paymentRequests.id, id));

/** Заявка: управляющий (своя точка), закупщик (своя) или гл. бухгалтер. Порог из настроек решает, один шаг или два (`planFor`). Повтор ключа — та же заявка. */
export async function createPaymentRequest(ctx: Ctx, input: CreatePaymentRequestInput): Promise<Result<CreateData>> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'payment_request.create', { locationId: a.locationId ?? undefined, authorUserId: ctx.actor.userId })) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    /** Повтор ключа: та же заявка `replayed`; ключ чужого автора — CONFLICT; ключа нет — `null`. */
    const replay = async () => {
      const [prior] = await tx.select({ id: paymentRequests.id, number: paymentRequests.number, status: paymentRequests.status, author: paymentRequests.authorUserId })
        .from(paymentRequests).where(eq(paymentRequests.idempotencyKey, a.idempotencyKey));
      if (!prior) return null;
      if (prior.author !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return ok<CreateData>({ id: prior.id, number: prior.number, status: prior.status, replayed: true });
    };
    const again = await replay();
    if (again) return again;
    let payeeName = a.payeeName ?? '';
    let payeeInn = a.payeeInn ?? null;
    if (a.supplierId) {
      const [s] = await tx.select({ name: suppliers.name, inn: suppliers.inn }).from(suppliers).where(eq(suppliers.id, a.supplierId));
      if (!s) fail('NOT_FOUND', 'debts.err.supplierNotFound');
      payeeName = s.name;
      payeeInn = payeeInn ?? s.inn ?? null;
      if (a.allocations) await planAllocation(tx, { supplierId: a.supplierId, legalEntityId: a.legalEntityId, amount: a.amount, explicit: a.allocations });
    }
    if (!payeeName) fail('VALIDATION', 'payRequests.err.payeeRequired');
    const number = `ЗП-${String(await nextNumber(tx, 'payment_request')).padStart(5, '0')}`;
    const [row] = await tx.insert(paymentRequests).values({ number, status: 'submitted', supplierId: a.supplierId ?? null, payeeName, payeeInn, amount: a.amount, legalEntityId: a.legalEntityId,
      locationId: a.locationId ?? null, articleId: a.articleId ?? null, purpose: a.purpose, dueDate: a.dueDate, invoiceFileId: a.invoiceFileId ?? null, allocations: a.allocations ?? null,
      idempotencyKey: a.idempotencyKey, authorUserId: ctx.actor.userId, createdAt: ctx.now })
      .onConflictDoNothing({ target: paymentRequests.idempotencyKey }).returning({ id: paymentRequests.id });
    // гонка двух одинаковых запросов: заявку уже записал первый — второй получает её повтором
    if (!row) return (await replay()) ?? fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    const founderMin = (await getSettings()).thresholds.paymentRequestFounderMin;
    const state = await requireApproval(tx, ctx, { subject: 'payment_request', subjectId: row.id, amount: a.amount, founderMin, data: { legalEntityId: a.legalEntityId } });
    // предложение гл. бухгалтера уже проверено им: если шаг один, заявка сразу утверждена
    const status: PaymentRequestStatus = state.complete ? 'approved' : state.done.length > 0 ? 'checked' : 'submitted';
    if (status !== 'submitted') await setStatus(tx, row.id, status);
    await recordEntityEvent(tx, ctx, { entity: 'payment_request', entityId: row.id, kind: 'created', toStatus: status, data: { number, amount: a.amount } });
    return ok<CreateData>({ id: row.id, number, status, replayed: false });
  }));
}

const decideSchema = z.object({ requestId: uuid, decision: z.enum(['approve', 'reject', 'return']), comment: z.string().trim().max(500).nullish() });

/** Шаг утверждения: проверка гл. бухгалтера, затем (выше порога) учредитель. Отказ и «вернуть» — с причиной; свою заявку не проверить и не утвердить. */
export async function decidePaymentRequest(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<StatusData>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [row] = await tx.select().from(paymentRequests).where(eq(paymentRequests.id, a.requestId)).for('update');
    if (!row) return err('NOT_FOUND', 'payRequests.err.notFound');
    if (row.status !== 'submitted' && row.status !== 'checked') return err('CONFLICT', 'payRequests.err.closed');
    if (a.decision !== 'approve' && !reason.safeParse(a.comment).success) return err('VALIDATION', 'money.err.reasonShort');
    const state = (await approvalState(tx, 'payment_request', [row.id])).get(row.id);
    if (!state?.next) return err('CONFLICT', 'payRequests.err.closed');
    if (a.decision === 'return') {
      if (!can(ctx.actor, state.next === 'check' ? 'approval.check' : 'approval.final', { authorUserId: row.authorUserId })) return err('FORBIDDEN', 'money.err.noOwnStep');
      await setStatus(tx, row.id, 'returned');
      await recordEntityEvent(tx, ctx, { entity: 'payment_request', entityId: row.id, kind: 'returned', fromStatus: row.status, toStatus: 'returned', reason: a.comment });
      return ok<StatusData>({ status: 'returned' as const });
    }
    const after = await recordApproval(tx, ctx, { subject: 'payment_request', subjectId: row.id, step: state.next, decision: a.decision === 'approve' ? 'approved' : 'rejected',
      comment: a.comment ?? null, legalEntityId: row.legalEntityId });
    const status: PaymentRequestStatus = a.decision === 'reject' ? 'rejected' : after.complete ? 'approved' : 'checked';
    await setStatus(tx, row.id, status);
    await recordEntityEvent(tx, ctx, { entity: 'payment_request', entityId: row.id, kind: a.decision === 'reject' ? 'rejected' : 'step', fromStatus: row.status, toStatus: status, reason: a.comment,
      data: { step: state.next } });
    return ok<StatusData>({ status });
  }));
}

const sentSchema = z.object({ requestId: uuid });

/** Бухгалтер по ИП (или гл. бухгалтер) отмечает «отправлено в банк» у утверждённой заявки своего ИП. «Оплачена» ставит только строка выписки. Повтор — то же состояние. */
export async function markRequestSent(ctx: Ctx, input: z.input<typeof sentSchema>): Promise<Result<StatusData>> {
  const parsed = sentSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const [row] = await tx.select().from(paymentRequests).where(eq(paymentRequests.id, parsed.data.requestId)).for('update');
    if (!row || !can(ctx.actor, 'payment_request.mark_sent', { legalEntityId: row.legalEntityId })) return err(row ? 'FORBIDDEN' : 'NOT_FOUND');
    if (row.status === 'sent' || row.status === 'paid') return ok<StatusData>({ status: row.status });
    if (row.status !== 'approved') return err('CONFLICT', 'payRequests.err.notApproved');
    await setStatus(tx, row.id, 'sent', { sentAt: ctx.now, sentByUserId: ctx.actor.userId });
    await recordEntityEvent(tx, ctx, { entity: 'payment_request', entityId: row.id, kind: 'sent', fromStatus: 'approved', toStatus: 'sent' });
    return ok<StatusData>({ status: 'sent' as const });
  }));
}

/**
 * Внутренняя (импорт выписки, таски 23 и 26): строка выписки оплатила заявку. Заявка поставщика гасит долг через книгу долгов (`applyBankPayment`) —
 * явные накладные пересобираются, если устарели. Повтор той же строки ничего не пишет.
 */
export async function settleRequestByBankLine(tx: Tx, ctx: Ctx, a: { requestId: Id; lineId: Id }): Promise<{ status: PaymentRequestStatus }> {
  const [row] = await tx.select().from(paymentRequests).where(eq(paymentRequests.id, a.requestId)).for('update');
  if (!row) fail('NOT_FOUND', 'payRequests.err.notFound');
  if (row.status === 'paid') return { status: 'paid' };
  if (row.status !== 'approved' && row.status !== 'sent') fail('CONFLICT', 'payRequests.err.notApproved');
  if (row.supplierId) await applyBankPayment(tx, ctx, { lineId: a.lineId, supplierId: row.supplierId, legalEntityId: row.legalEntityId, amount: row.amount,
    allocations: (row.allocations as { invoiceEntryId: Id; amount: number }[] | null) ?? null });
  await setStatus(tx, row.id, 'paid', { paidLineId: a.lineId, paidAt: ctx.now });
  await recordEntityEvent(tx, ctx, { entity: 'payment_request', entityId: row.id, kind: 'paid', fromStatus: row.status, toStatus: 'paid', data: { lineId: a.lineId } });
  return { status: 'paid' };
}

const cancelSchema = z.object({ requestId: uuid, reason });

/** Отмена: автор — пока заявку не оплатили; гл. бухгалтер — и оплаченную: долг по накладным снова открыт (`reversePaymentBySource`). */
export async function cancelPaymentRequest(ctx: Ctx, input: z.input<typeof cancelSchema>): Promise<Result<StatusData>> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [row] = await tx.select().from(paymentRequests).where(eq(paymentRequests.id, a.requestId)).for('update');
    if (!row) return err('NOT_FOUND', 'payRequests.err.notFound');
    const isAuthor = row.authorUserId === ctx.actor.userId;
    const isChief = can(ctx.actor, 'debts.pay');
    if (row.status === 'cancelled') return ok<StatusData>({ status: 'cancelled' as const });
    if (row.status === 'paid' ? !isChief : !(isAuthor || isChief)) return err('FORBIDDEN');
    if (row.status !== 'paid' && !EDITABLE.includes(row.status) && row.status !== 'sent') return err('CONFLICT', 'payRequests.err.closed');
    if (row.status === 'paid' && row.paidLineId) await reversePaymentBySource(tx, { sourceKind: 'bank_line', sourceId: row.paidLineId, at: ctx.now, userId: ctx.actor.userId });
    // отмена откатывает долг, но не банк: связь строки выписки с отменённой заявкой снимается (строка снова к разносу)
    if (row.status === 'paid' && row.paidLineId) await releaseBankLine(tx, { lineId: row.paidLineId, userId: ctx.actor.userId, at: ctx.now, reason: 'requestCancelled' });
    await setStatus(tx, row.id, 'cancelled');
    await recordEntityEvent(tx, ctx, { entity: 'payment_request', entityId: row.id, kind: 'cancelled', fromStatus: row.status, toStatus: 'cancelled', reason: a.reason });
    return ok<StatusData>({ status: 'cancelled' as const });
  }));
}
