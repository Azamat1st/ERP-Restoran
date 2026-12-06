// Выплата учредителю (M-63): создаёт гл. бухгалтер; ниже порога `founderPayoutBothMin` подтверждает один учредитель, не получатель,
// от порога и выше — оба. Движений до подтверждений нет; в расходы и план-факт выплата не входит (поток `founder_payout`, pnl: null).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { bankAccounts, moneyDocs, users } from '@/db/schema';
import { alertActionLabelKey, autoClose, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { approvalState, planFor, recordApproval, requireApproval } from '../approvals';
import { businessDateOf, createMoneyDoc, transitionMoneyDoc } from '../docs';
import { ensurePlace } from '../places';
import { defaultProfitMonth, monthSchema } from './month';

const uuid = z.uuid('errors.field.invalid');
const createSchema = z.object({
  idempotencyKey: uuid, amount: z.number().int().positive('money.err.amountInvalid').max(Number.MAX_SAFE_INTEGER), payeeUserId: uuid,
  source: z.enum(['main_cash', 'bank_account']), bankAccountId: uuid.nullish(), comment: z.string().trim().max(500).nullish(),
  /** За какой месяц прибыли (R51); не задан — прошлый месяц по поясу бизнеса. */
  profitMonth: monthSchema.nullish(),
});
export type FounderPayoutInput = z.input<typeof createSchema>;
export type FounderPayoutResult = { docId: Id; number: number; status: string; both: boolean; replayed: boolean };

export const founderAlertKey = (docId: Id, stepIndex = 0): string => (stepIndex === 0 ? `founder_payout:${docId}` : `founder_payout:${docId}:${stepIndex + 1}`);

type AlertData = { docId: Id; number: number; amount: Money; payee: string; both: boolean; step: string; source: string };

async function raiseFor(tx: Tx, ctx: Ctx, stepIndex: number, d: AlertData): Promise<void> {
  await raise(tx, { type: 'founder_payout', dedupeKey: founderAlertKey(d.docId, stepIndex), at: ctx.now, documentId: null, data: { ...d } });
}

/**
 * Не создаём выплату-тупик: подписывают учредители, кроме автора (он шагов своего утверждения не делает) и получателя (первым не открывает);
 * выше порога вторым может быть получатель, но не тот, кто уже подписал. Пустующая роль гл. бухгалтера ничего не меняет.
 */
async function unsignableReason(tx: Tx, ctx: Ctx, payeeUserId: Id, plan: readonly string[]): Promise<string | null> {
  const founders = (await tx.select({ id: users.id }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true)))).map((f) => f.id);
  if (founders.length < 2) return 'founders.err.soleFounder';
  const others = founders.filter((id) => id !== ctx.actor.userId);
  const openers = others.filter((id) => id !== payeeUserId);
  if (openers.length === 0) return 'founders.err.noSigners';
  if (plan.length < 2) return null;
  return openers.some((first) => others.some((second) => second !== first)) ? null : 'founders.err.noSigners';
}

/** Создаёт выплату на подтверждение. Повтор ключа тем же автором — прежний результат; чужой автор с тем же ключом — CONFLICT. */
export async function createFounderPayout(ctx: Ctx, input: FounderPayoutInput): Promise<Result<FounderPayoutResult>> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'founder.payout.create')) return err('FORBIDDEN');
  if (a.source === 'bank_account' && !a.bankAccountId) return err('VALIDATION', 'founders.err.accountRequired');
  return catchFailure(() => withTx(async (tx) => {
    const [payee] = await tx.select({ id: users.id, name: users.fullName, role: users.role, active: users.isActive }).from(users).where(eq(users.id, a.payeeUserId));
    if (!payee || payee.role !== 'admin' || !payee.active) return err('VALIDATION', 'founders.err.payeeNotFounder');
    const founderMin = (await getSettings()).thresholds.founderPayoutBothMin;
    const unsignable = await unsignableReason(tx, ctx, a.payeeUserId, planFor('founder_payout', a.amount, founderMin));
    if (unsignable) return err('VALIDATION', unsignable);
    let fromPlaceId: Id;
    let legalEntityId: Id | null = null;
    if (a.source === 'main_cash') fromPlaceId = await ensurePlace(tx, { kind: 'main_cash' }, ctx.now);
    else {
      const [account] = await tx.select({ id: bankAccounts.id, legalEntityId: bankAccounts.legalEntityId }).from(bankAccounts).where(eq(bankAccounts.id, a.bankAccountId as Id));
      if (!account) return err('NOT_FOUND', 'founders.err.accountNotFound');
      legalEntityId = account.legalEntityId;
      fromPlaceId = await ensurePlace(tx, { kind: 'bank_account', refId: account.id, legalEntityId }, ctx.now);
    }
    const profitMonth = a.profitMonth ?? defaultProfitMonth(await businessDateOf(tx, ctx.now));
    const created = await createMoneyDoc(tx, ctx, { type: 'founder_payout', status: 'awaiting_approval', flow: 'founder_payout', fromPlaceId, legalEntityId, amount: a.amount,
      reason: a.comment ?? null, counterpartyUserId: a.payeeUserId, idempotencyKey: a.idempotencyKey, profitMonth });
    if (created.replayed) {
      const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, created.id));
      const state = (await approvalState(tx, 'founder_payout', [created.id])).get(created.id);
      return { ok: true as const, data: { docId: created.id, number: created.number, status: doc.status as string, both: (state?.plan.length ?? 1) > 1, replayed: true } satisfies FounderPayoutResult, replayed: true };
    }
    const state = await requireApproval(tx, ctx, { subject: 'founder_payout', subjectId: created.id, amount: a.amount, founderMin, data: { payeeUserId: a.payeeUserId } });
    const both = state.plan.length > 1;
    await raiseFor(tx, ctx, 0, { docId: created.id, number: created.number, amount: a.amount, payee: payee.name, both, step: state.next ?? 'approve', source: a.source });
    return ok<FounderPayoutResult>({ docId: created.id, number: created.number, status: 'awaiting_approval', both, replayed: false });
  }));
}

const decideSchema = z.object({ docId: uuid, decision: z.enum(['approved', 'rejected']), comment: z.string().trim().max(500).nullish() });
type DecideArgs = z.infer<typeof decideSchema> & { viaAlert?: boolean };
export type FounderDecision = { docId: Id; status: string; complete: boolean };

/** Шаг подтверждения внутри транзакции (кнопка тревоги тоже сюда). Последний шаг проводит выплату; отказ закрывает документ. */
export async function decideFounderPayoutInternal(tx: Tx, ctx: Ctx, a: DecideArgs): Promise<FounderDecision> {
  const [doc] = await tx.select().from(moneyDocs).where(and(eq(moneyDocs.id, a.docId), eq(moneyDocs.type, 'founder_payout'))).for('update');
  if (!doc) fail('NOT_FOUND', 'money.err.docNotFound');
  const before = (await approvalState(tx, 'founder_payout', [doc.id])).get(doc.id);
  if (!before) fail('NOT_FOUND', 'money.err.approvalNotFound');
  const stepIndex = before.done.length;
  // получатель не открывает подтверждение своей выплаты — отказ с понятным ключом (вторым из двух подписей он закрывает её)
  if (before.next === 'approve' && doc.counterpartyUserId === ctx.actor.userId) fail('FORBIDDEN', 'money.err.ownRequest');
  const state = await recordApproval(tx, ctx, { subject: 'founder_payout', subjectId: doc.id, step: before.next ?? 'approve', decision: a.decision, comment: a.comment ?? null });
  const closeReason = (reasonKey: string) => autoClose(tx, { dedupeKey: founderAlertKey(doc.id, stepIndex), reasonKey, at: ctx.now });
  if (state.rejected) {
    await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'rejected', reason: a.comment ?? null });
    if (!a.viaAlert) await closeReason('founders.alert.payoutRejected');
    return { docId: doc.id, status: 'rejected', complete: false };
  }
  if (state.complete) {
    await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'approved' });
    const done = await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'done' });
    if (!a.viaAlert) await closeReason('founders.alert.payoutDone');
    return { docId: doc.id, status: done.status, complete: true };
  }
  // первая подпись из двух: тревога переходит ко второму учредителю
  if (!a.viaAlert) await closeReason('founders.alert.payoutNextStep');
  const [payee] = doc.counterpartyUserId ? await tx.select({ name: users.fullName }).from(users).where(eq(users.id, doc.counterpartyUserId)) : [];
  await raiseFor(tx, ctx, stepIndex + 1, { docId: doc.id, number: doc.number, amount: doc.amount, payee: payee?.name ?? '', both: true, step: state.next ?? 'second_approve',
    source: doc.toPlaceId ? 'main_cash' : 'bank_account' });
  return { docId: doc.id, status: 'awaiting_approval', complete: false };
}

/** Подтверждение или отказ учредителя. Получатель своей выплаты её не подтверждает; гл. бухгалтер — тоже (право учредителя). */
export async function decideFounderPayout(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<FounderDecision>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'founder.payout.confirm')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => ok(await decideFounderPayoutInternal(tx, ctx, parsed.data))));
}

const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef => ({ key, labelKey: `founders.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });

export function registerFounderPayoutAlert(): void {
  registerAlertType({ type: 'founder_payout',
    actions: [{ id: 'confirm', labelKey: alertActionLabelKey('confirm') }, { id: 'reject', labelKey: alertActionLabelKey('reject') }],
    fields: [field('number', 'text'), field('amount', 'money', 'finance'), field('payee', 'text'), field('both', 'text'), field('step', 'text')],
    onAction: async (tx, ctx, alert, actionId, input) => {
      const docId = alert.data.docId as string | undefined;
      if (!docId) fail('VALIDATION', 'founders.err.alertNoDoc');
      await decideFounderPayoutInternal(tx, ctx, { docId, decision: actionId === 'confirm' ? 'approved' : 'rejected', comment: input.comment, viaAlert: true });
    } });
}
