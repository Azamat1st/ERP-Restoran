// Команды подотчёта (M-39 – M-43): выдача → «Получил» → закупки → возврат остатка → проверка гл. бухгалтером → закрытие.
// Деньги — только документами `money_docs` и движениями места «подотчёт»; здесь — жизненный цикл `advances`.
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { advanceLimits, advances, bankAccounts, moneyDocs, users } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { approvalState, confirmMoneyDoc, createMoneyDoc, ensurePlace, recordApproval, requireApproval, transitionMoneyDoc } from '@/domain/money';
import { APPROVAL_DECISIONS, APPROVAL_STEPS } from '@/domain/money/types';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { advanceBalanceOf, advanceLimitOf, advancePlace } from './balance';
import { actingAdvanceOf, linkAdvance } from './links';

const uuid = z.uuid('errors.field.invalid');
const key = z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid');
const kopecks = z.number('errors.field.invalid').int('errors.field.invalid').min(1, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
const APPROVAL = 'advance_issue' as const;
type AdvanceRow = typeof advances.$inferSelect;
export type ReturnResult = { advanceId: Id; status: string; docId: Id | null; replayed: boolean };
export type CheckResult = { advanceId: Id; status: string; owedDocId: Id | null };
export type AdvanceResult = { advanceId: Id; docId: Id; status: string; replayed: boolean };

async function lockAdvance(tx: Tx, advanceId: Id): Promise<AdvanceRow> {
  const [row] = await tx.select().from(advances).where(eq(advances.id, advanceId)).for('update');
  if (!row) fail('NOT_FOUND', 'advances.err.notFound');
  return row;
}

const event = (tx: Tx, ctx: Ctx, a: AdvanceRow, kind: string, to: string, data?: Record<string, unknown>) =>
  recordEntityEvent(tx, ctx, { entity: 'advance', entityId: a.id, kind, fromStatus: a.status, toStatus: to, data });

async function setStatus(tx: Tx, ctx: Ctx, a: AdvanceRow, to: AdvanceRow['status'], patch: Partial<AdvanceRow> = {}): Promise<void> {
  await tx.update(advances).set({ status: to, ...patch }).where(eq(advances.id, a.id));
  await event(tx, ctx, a, to, to);
}

/** Выдача утверждена целиком — документ `approved` (деньги пойдут при «Получил»). Нет — ждёт шагов. */
async function settleIssue(tx: Tx, ctx: Ctx, docId: Id): Promise<boolean> {
  const state = (await approvalState(tx, APPROVAL, [docId])).get(docId);
  if (!state?.complete) return false;
  await transitionMoneyDoc(tx, ctx, { docId, to: 'approved' });
  return true;
}

/** Закупщик под выдачу и новая «выдача» по перерасходу: общий путь создания документа и предложения на утверждение. */
async function proposeIssue(tx: Tx, ctx: Ctx, a: { idempotencyKey: string; purchaserUserId: Id; amount: number; fromPlaceId: Id; legalEntityId: Id | null; comment: string | null }) {
  const toPlaceId = await advancePlace(tx, a.purchaserUserId, ctx.now);
  const created = await createMoneyDoc(tx, ctx, { type: 'advance_issue', status: 'awaiting_approval', fromPlaceId: a.fromPlaceId, toPlaceId, amount: a.amount,
    legalEntityId: a.legalEntityId, counterpartyUserId: a.purchaserUserId, reason: a.comment, idempotencyKey: a.idempotencyKey });
  if (created.replayed) return { ...created, approved: false };
  const { thresholds } = await getSettings();
  await requireApproval(tx, ctx, { subject: APPROVAL, subjectId: created.id, amount: a.amount, founderMin: thresholds.advanceIssueFounderMin,
    data: { payeeUserId: a.purchaserUserId, purchaserUserId: a.purchaserUserId } });
  return { ...created, approved: await settleIssue(tx, ctx, created.id) };
}

const issueSchema = z.object({
  idempotencyKey: key, purchaserUserId: uuid, amount: kopecks, source: z.enum(['main_cash', 'bank_account']),
  bankAccountId: uuid.nullish(), comment: z.string().trim().max(500).nullish(),
});

/**
 * Выдать подотчёт закупщику из главной кассы или со счёта ИП (M-39). Прошлый не закрыт — CONFLICT; выше лимита закупщика — VALIDATION.
 * Ниже порога `advanceIssueFounderMin` — шаг гл. бухгалтера, выше — ещё учредитель; потом ждёт «Получил».
 */
export async function issueAdvance(ctx: Ctx, input: z.input<typeof issueSchema>): Promise<Result<AdvanceResult>> {
  const parsed = issueSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'advance.issue')) return err('FORBIDDEN');
    /** Повтор ключа: та же выдача `replayed`; ключ чужой или занят другим документом — CONFLICT; ключа нет — `null`. */
    const replay = async (): Promise<Result<AdvanceResult> | null> => {
      const [existingDoc] = await tx.select({ id: moneyDocs.id, status: moneyDocs.status, author: moneyDocs.authorUserId }).from(moneyDocs).where(eq(moneyDocs.idempotencyKey, a.idempotencyKey));
      if (!existingDoc) return null;
      if (existingDoc.author !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
      const [adv] = await tx.select().from(advances).where(eq(advances.moneyDocId, existingDoc.id));
      if (!adv) return err('CONFLICT', 'ledger.idempotencyKeyTaken'); // ключ занят чужим документом (компенсация перерасхода)
      return ok<AdvanceResult>({ advanceId: adv.id, docId: existingDoc.id, status: adv.status, replayed: true });
    };
    const again = await replay();
    if (again) return again;
    const [purchaser] = await tx.select({ role: users.role, active: users.isActive }).from(users).where(eq(users.id, a.purchaserUserId));
    if (!purchaser || purchaser.role !== 'purchaser' || !purchaser.active) return err('VALIDATION', 'advances.err.notPurchaser');
    const [open] = await tx.select({ id: advances.id }).from(advances).where(and(eq(advances.purchaserUserId, a.purchaserUserId), inArray(advances.status, ['issued', 'received', 'reported', 'checked']))).limit(1);
    // незакрытую выдачу мог только что записать первый из двух одинаковых запросов: тогда это повтор, а не «прошлый не закрыт»
    if (open) return (await replay()) ?? err('CONFLICT', 'advances.err.previousNotClosed');
    const limit = await advanceLimitOf(tx, a.purchaserUserId);
    if (a.amount > limit) return err('VALIDATION', 'advances.err.overLimit', { meta: { limit, amount: a.amount } });
    let legalEntityId: Id | null = null;
    let fromPlaceId: Id;
    if (a.source === 'bank_account') {
      if (!a.bankAccountId) return err('VALIDATION', 'advances.err.bankAccountRequired');
      const [acc] = await tx.select({ le: bankAccounts.legalEntityId, active: bankAccounts.isActive }).from(bankAccounts).where(eq(bankAccounts.id, a.bankAccountId));
      if (!acc?.active) return err('VALIDATION', 'advances.err.bankAccountRequired');
      legalEntityId = acc.le;
      fromPlaceId = await ensurePlace(tx, { kind: 'bank_account', refId: a.bankAccountId, legalEntityId: acc.le }, ctx.now);
    } else {
      fromPlaceId = await ensurePlace(tx, { kind: 'main_cash' }, ctx.now);
    }
    const proposal = await proposeIssue(tx, ctx, { idempotencyKey: a.idempotencyKey, purchaserUserId: a.purchaserUserId, amount: a.amount, fromPlaceId, legalEntityId, comment: a.comment ?? null });
    // гонка двух одинаковых запросов: документ уже создан первым (вместе с выдачей) — второй получает её повтором, а не вставляет вторую
    if (proposal.replayed) return (await replay()) ?? err('CONFLICT', 'ledger.idempotencyKeyTaken');
    const [row] = await tx.insert(advances).values({ purchaserUserId: a.purchaserUserId, moneyDocId: proposal.id, amount: a.amount, source: a.source, status: 'issued', issuedAt: ctx.now }).returning();
    await event(tx, ctx, row, 'issued', 'issued', { amount: a.amount, source: a.source });
    return ok<AdvanceResult>({ advanceId: row.id, docId: proposal.id, status: proposal.approved ? 'approved' : 'awaiting_approval', replayed: false });
  }));
}

const decideSchema = z.object({ docId: uuid, step: z.enum(APPROVAL_STEPS), decision: z.enum(APPROVAL_DECISIONS), comment: z.string().trim().max(500).nullish() });

/** Шаг утверждения выдачи в подотчёт (в том числе «компания должна закупщику»). Отказ — с причиной, подотчёт закрывается без денег. */
export async function decideAdvanceIssue(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<{ docId: Id; status: string }>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'advance.issue')) return err('FORBIDDEN');
    const [doc] = await tx.select({ type: moneyDocs.type, status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, a.docId)).for('update');
    if (!doc || doc.type !== 'advance_issue') return err('NOT_FOUND', 'money.err.docNotFound');
    if (doc.status !== 'awaiting_approval') return err('CONFLICT', 'money.err.docTransition');
    if (a.decision === 'rejected' && (a.comment?.trim().length ?? 0) < 3) return err('VALIDATION', 'advances.err.reasonShort');
    const [adv] = await tx.select().from(advances).where(eq(advances.moneyDocId, a.docId));
    const compensation = adv ? null : (await tx.select().from(advances).where(eq(advances.compensationDocId, a.docId)))[0];
    const found = adv ?? compensation;
    if (!found) return err('NOT_FOUND', 'advances.err.notFound');
    const row = await lockAdvance(tx, found.id);
    await recordApproval(tx, ctx, { subject: APPROVAL, subjectId: a.docId, step: a.step, decision: a.decision, comment: a.comment ?? null, payeeUserId: row.purchaserUserId });
    if (a.decision === 'rejected') {
      await transitionMoneyDoc(tx, ctx, { docId: a.docId, to: 'rejected', reason: a.comment });
      if (!compensation) await setStatus(tx, ctx, row, 'closed', { closedAt: ctx.now });
      return ok({ docId: a.docId, status: 'rejected' });
    }
    if (!(await settleIssue(tx, ctx, a.docId))) return ok({ docId: a.docId, status: 'awaiting_approval' });
    if (!compensation) return ok({ docId: a.docId, status: 'approved' });
    await transitionMoneyDoc(tx, ctx, { docId: a.docId, to: 'done', allowOverdraft: true });
    await setStatus(tx, ctx, row, 'closed', { closedAt: ctx.now });
    await autoClose(tx, { dedupeKey: `advance_overdue:${row.id}`, reasonKey: 'advances.alert.closed', at: ctx.now });
    return ok({ docId: a.docId, status: 'done' });
  }));
}

const idSchema = z.object({ advanceId: uuid });

/** «Получил»: закупщик подтверждает деньги на руках; выдача должна быть утверждена. Движения пишутся здесь. */
export async function confirmAdvanceReceived(ctx: Ctx, input: z.input<typeof idSchema>): Promise<Result<{ advanceId: Id; status: string }>> {
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const row = await lockAdvance(tx, parsed.data.advanceId);
    if (!can(ctx.actor, 'advance.receive', { authorUserId: row.purchaserUserId })) return err('FORBIDDEN');
    if (row.status !== 'issued') return err('CONFLICT', 'advances.err.alreadyReceived');
    const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, row.moneyDocId));
    if (doc.status !== 'approved') return err('CONFLICT', 'advances.err.notApproved');
    await transitionMoneyDoc(tx, ctx, { docId: row.moneyDocId, to: 'done' });
    await setStatus(tx, ctx, row, 'received', { receivedAt: ctx.now });
    return ok({ advanceId: row.id, status: 'received' });
  }));
}

const returnSchema = z.object({ idempotencyKey: key, advanceId: uuid, amount: z.number('errors.field.invalid').int('errors.field.invalid').min(0, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid') });

/**
 * Вернуть остаток туда, откуда выдали (M-43, R34): в главную кассу или на тот же счёт ИП. Сумма > 0 — двухсторонний документ, ждёт
 * подтверждения гл. бухгалтера; 0 — «отчитаться» без возврата, если остатка нет. Больше остатка вернуть нельзя. Возврат помнит выдачу.
 */
export async function returnAdvanceRemainder(ctx: Ctx, input: z.input<typeof returnSchema>): Promise<Result<ReturnResult>> {
  const parsed = returnSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const row = await lockAdvance(tx, a.advanceId);
    if (!can(ctx.actor, 'advance.receive', { authorUserId: row.purchaserUserId })) return err('FORBIDDEN');
    if (a.amount > 0) {
      const [again] = await tx.select({ id: moneyDocs.id }).from(moneyDocs).where(eq(moneyDocs.idempotencyKey, a.idempotencyKey));
      if (again && again.id === row.returnDocId) return ok<ReturnResult>({ advanceId: row.id, status: row.status, docId: again.id, replayed: true });
    }
    // Закрытая выдача с деньгами на руках (закупку из неё отменили после закрытия): остаток возвращают по ней же, выдача остаётся закрытой.
    const closedWithMoney = row.status === 'closed' && a.amount > 0 && (await actingAdvanceOf(tx, row.purchaserUserId))?.id === row.id;
    if (row.status !== 'received' && !closedWithMoney) return err('CONFLICT', 'advances.err.notReceived');
    const balance = await advanceBalanceOf(tx, row.purchaserUserId);
    if (a.amount === 0) {
      if (balance > 0) return err('VALIDATION', 'advances.err.remainderLeft', { meta: { balance } });
      await setStatus(tx, ctx, row, 'reported', { reportedAt: ctx.now });
      return ok<ReturnResult>({ advanceId: row.id, status: 'reported', docId: null, replayed: false });
    }
    if (a.amount > balance) return err('VALIDATION', 'advances.err.returnTooMuch', { meta: { balance } });
    if (row.returnDocId) {
      const [pending] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, row.returnDocId));
      if (pending?.status === 'awaiting_counterparty') return err('CONFLICT', 'advances.err.returnPending');
    }
    const [issue] = await tx.select({ fromPlaceId: moneyDocs.fromPlaceId, legalEntityId: moneyDocs.legalEntityId }).from(moneyDocs).where(eq(moneyDocs.id, row.moneyDocId));
    const created = await createMoneyDoc(tx, ctx, { type: 'advance_return', status: 'awaiting_counterparty', fromPlaceId: await advancePlace(tx, row.purchaserUserId, ctx.now),
      toPlaceId: issue?.fromPlaceId ?? (await ensurePlace(tx, { kind: 'main_cash' }, ctx.now)), legalEntityId: issue?.legalEntityId ?? null,
      amount: a.amount, idempotencyKey: a.idempotencyKey });
    await linkAdvance(tx, { advanceId: row.id, kind: 'return', refId: created.id, at: ctx.now });
    await tx.update(advances).set({ returnDocId: created.id }).where(eq(advances.id, row.id));
    await event(tx, ctx, row, 'return_started', row.status, { amount: a.amount });
    return ok<ReturnResult>({ advanceId: row.id, status: row.status, docId: created.id, replayed: created.replayed });
  }));
}

/** Гл. бухгалтер принимает возвращённые деньги: движения пишутся; остатка не осталось — подотчёт «отчитался». */
export async function confirmAdvanceReturn(ctx: Ctx, input: z.input<typeof idSchema>): Promise<Result<{ advanceId: Id; status: string }>> {
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'advance.check')) return err('FORBIDDEN');
    const row = await lockAdvance(tx, parsed.data.advanceId);
    if (!row.returnDocId) return err('CONFLICT', 'advances.err.noReturn');
    await confirmMoneyDoc(tx, ctx, { docId: row.returnDocId });
    if (row.status === 'closed' || (await advanceBalanceOf(tx, row.purchaserUserId)) > 0) return ok({ advanceId: row.id, status: row.status });
    await setStatus(tx, ctx, row, 'reported', { reportedAt: ctx.now });
    return ok({ advanceId: row.id, status: 'reported' });
  }));
}

/**
 * Проверка гл. бухгалтером (M-43): чеки и суммы сошлись — подотчёт закрыт. Перерасход (остаток < 0) создаёт выдачу
 * «компания должна закупщику» на утверждение; подотчёт закроется, когда она пройдёт.
 */
export async function checkAdvance(ctx: Ctx, input: z.input<typeof idSchema>): Promise<Result<CheckResult>> {
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'advance.check')) return err('FORBIDDEN');
    const row = await lockAdvance(tx, parsed.data.advanceId);
    if (row.status !== 'reported') return err('CONFLICT', 'advances.err.notReported');
    const balance = await advanceBalanceOf(tx, row.purchaserUserId);
    if (balance > 0) return err('VALIDATION', 'advances.err.remainderLeft', { meta: { balance } });
    if (balance === 0) {
      await setStatus(tx, ctx, row, 'closed', { checkedBy: ctx.actor.userId, checkedAt: ctx.now, closedAt: ctx.now });
      await autoClose(tx, { dedupeKey: `advance_overdue:${row.id}`, reasonKey: 'advances.alert.closed', at: ctx.now });
      return ok<CheckResult>({ advanceId: row.id, status: 'closed', owedDocId: null });
    }
    const owed = await proposeIssue(tx, ctx, { idempotencyKey: `advance-owed:${row.id}`, purchaserUserId: row.purchaserUserId, amount: -balance,
      fromPlaceId: await ensurePlace(tx, { kind: 'main_cash' }, ctx.now), legalEntityId: null, comment: 'Перерасход подотчёта: компания должна закупщику' });
    await setStatus(tx, ctx, row, 'checked', { checkedBy: ctx.actor.userId, checkedAt: ctx.now, compensationDocId: owed.id });
    if (owed.approved) {
      await transitionMoneyDoc(tx, ctx, { docId: owed.id, to: 'done', allowOverdraft: true });
      await setStatus(tx, ctx, { ...row, status: 'checked' }, 'closed', { closedAt: ctx.now });
      return ok<CheckResult>({ advanceId: row.id, status: 'closed', owedDocId: owed.id });
    }
    return ok<CheckResult>({ advanceId: row.id, status: 'checked', owedDocId: owed.id });
  }));
}

const limitSchema = z.object({ purchaserUserId: uuid, limit: kopecks });

/** Личный лимит подотчёта закупщика (M.3.5); действует последнее значение. */
export async function setAdvanceLimit(ctx: Ctx, input: z.input<typeof limitSchema>): Promise<Result<{ limit: number }>> {
  const parsed = limitSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'advance.issue')) return err('FORBIDDEN');
    const [purchaser] = await tx.select({ role: users.role }).from(users).where(eq(users.id, parsed.data.purchaserUserId));
    if (purchaser?.role !== 'purchaser') return err('VALIDATION', 'advances.err.notPurchaser');
    await tx.insert(advanceLimits).values({ purchaserUserId: parsed.data.purchaserUserId, limit: parsed.data.limit, setBy: ctx.actor.userId, setAt: ctx.now });
    return ok({ limit: parsed.data.limit });
  }));
}
