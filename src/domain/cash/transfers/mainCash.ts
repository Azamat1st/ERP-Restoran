// Выдачи из главной кассы и расход менеджера: через утверждение (M.3.4), движения — только после завершённых шагов.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cashTransfers, locations, moneyDocs } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { applyDebtPaymentOfDoc } from '@/domain/payables/debts/payDoc';
import { addEmployeeDebtInternal, checkSalaryAdvance, raiseAdvanceOverLimit, type SalaryAdvanceCheck } from '@/domain/payroll';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { approvalState, createMoneyDoc, ensurePlace, postMoneyMovements, recordApproval, requireApproval, systemArticleId, transitionMoneyDoc } from '@/domain/money';
import { APPROVAL_DECISIONS, APPROVAL_STEPS, type MoneyFlow } from '@/domain/money/types';
import { err, localDateIn, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { key, kopecks, mainPlace, managerPlace, reasonText, uuid } from './shared';

const issueSchema = z.object({
  idempotencyKey: key, amount: kopecks,
  purpose: z.enum(['encashment', 'expense', 'founder', 'salary_advance']),
  /** Инкассация — на счёт; расход — статья и фото чека; учредителю — получатель; зарплатный аванс — сотрудник и расчётный месяц (M-102). */
  bankAccountId: uuid.nullish(), articleId: uuid.nullish(), receiptFileId: uuid.nullish(), payeeUserId: uuid.nullish(), comment: z.string().trim().max(500).nullish(),
  employeeId: uuid.nullish(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.field.invalid').nullish(), acknowledged: z.boolean().nullish(),
});

export type IssueResult = { docId: Id; number: number; status: string; replayed: boolean };
const APPROVAL = 'main_cash_issue' as const;

type Tx = Parameters<Parameters<typeof withTx>[0]>[0];

/** Предложение утверждается; завершено сразу (гл. бухгалтер ниже порога сам делает единственный шаг) — документ проводится. */
export async function settleMainCashIssue(tx: Tx, ctx: Ctx, docId: Id): Promise<string> {
  const state = (await approvalState(tx, APPROVAL, [docId])).get(docId);
  if (state?.complete) {
    await transitionMoneyDoc(tx, ctx, { docId, to: 'approved' });
    return (await transitionMoneyDoc(tx, ctx, { docId, to: 'done' })).status;
  }
  return 'awaiting_approval';
}

/** Выдача из главной кассы: инкассация на счёт, расход с чеком, выплата учредителю, зарплатный аванс сотруднику. Ниже порога — шаг гл. бухгалтера, выше — ещё учредитель. */
export async function issueFromMainCash(ctx: Ctx, input: z.input<typeof issueSchema>): Promise<Result<IssueResult>> {
  const parsed = issueSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'cash.main.issue')) return err('FORBIDDEN');
    if (a.purpose === 'encashment' && !a.bankAccountId) return err('VALIDATION', 'transfers.err.bankAccountRequired');
    if (a.purpose === 'expense' && (!a.articleId || !a.receiptFileId)) return err('VALIDATION', 'transfers.err.articleReceiptRequired');
    if (a.purpose === 'founder' && !a.payeeUserId) return err('VALIDATION', 'transfers.err.payeeRequired');
    if (a.purpose === 'salary_advance' && (!a.employeeId || !a.month)) return err('VALIDATION', 'transfers.err.advanceEmployeeRequired');
    const settings = await getSettings();
    const from = await mainPlace(tx, ctx.now);
    // повтор ключа не проверяет порог заново: выданное прошлой попыткой уже входит в сумму месяца
    const [prior] = await tx.select({ id: moneyDocs.id }).from(moneyDocs).where(eq(moneyDocs.idempotencyKey, a.idempotencyKey));
    const advance: SalaryAdvanceCheck | null = a.purpose === 'salary_advance' && !prior
      ? await checkSalaryAdvance(tx, { employeeId: a.employeeId as string, month: a.month as string, amount: a.amount, acknowledged: a.acknowledged ?? false }) : null;
    const flow: MoneyFlow = a.purpose === 'encashment' ? 'transfer' : a.purpose === 'expense' ? 'expense' : a.purpose === 'salary_advance' ? 'salary_advance' : 'founder_payout';
    const to = a.purpose === 'encashment' ? await ensurePlace(tx, { kind: 'bank_account', refId: a.bankAccountId }, ctx.now) : null;
    const created = await createMoneyDoc(tx, ctx, { type: 'main_cash_issue', status: 'awaiting_approval', flow, fromPlaceId: from, toPlaceId: to, amount: a.amount,
      articleId: a.articleId ?? null, reason: a.comment ?? null, counterpartyUserId: a.payeeUserId ?? null, idempotencyKey: a.idempotencyKey,
      ...(a.purpose === 'salary_advance' ? { locationId: advance?.locationId ?? null, legalEntityId: advance?.legalEntityId ?? null, employeeId: a.employeeId, payrollMonth: a.month } : {}),
      photos: a.receiptFileId ? [{ fileId: a.receiptFileId, role: 'receipt' }] : undefined });
    if (created.replayed) {
      const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, created.id));
      return ok<IssueResult>({ docId: created.id, number: created.number, status: doc.status, replayed: true });
    }
    await requireApproval(tx, ctx, { subject: APPROVAL, subjectId: created.id, amount: a.amount, founderMin: settings.thresholds.mainCashIssueApprovalMin,
      data: { purpose: a.purpose, payeeUserId: a.payeeUserId ?? null } });
    if (advance?.over) {
      const [place] = advance.locationId ? await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, advance.locationId)) : [];
      await raiseAdvanceOverLimit(tx, ctx, { employeeId: a.employeeId as string, month: a.month as string, locationId: advance.locationId, location: place?.name ?? '',
        date: localDateIn(ctx.now, settings.timezone), amount: a.amount, over: advance.over });
    }
    return ok<IssueResult>({ docId: created.id, number: created.number, status: await settleMainCashIssue(tx, ctx, created.id), replayed: false });
  }));
}

const expenseSchema = z.object({ idempotencyKey: key, amount: kopecks, articleId: uuid, receiptFileId: uuid, comment: z.string().trim().max(500).nullish() });

/**
 * Расход менеджера кассы из собранных наличных (M-31): статья и фото обязательны. До порога `managerExpenseMax` — сразу; выше —
 * только после проверки гл. бухгалтера; 0 — запрет.
 */
export async function recordManagerExpense(ctx: Ctx, input: z.input<typeof expenseSchema>): Promise<Result<IssueResult>> {
  const parsed = expenseSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'cash.manager_expense')) return err('FORBIDDEN');
    const max = (await getSettings()).thresholds.managerExpenseMax;
    if (max <= 0) return err('VALIDATION', 'transfers.err.expenseDisabled');
    const needsApproval = a.amount > max;
    const created = await createMoneyDoc(tx, ctx, { type: 'manager_expense', status: needsApproval ? 'awaiting_approval' : 'draft', fromPlaceId: await managerPlace(tx, ctx.actor.userId, ctx.now),
      amount: a.amount, articleId: a.articleId, reason: a.comment ?? null, idempotencyKey: a.idempotencyKey, photos: [{ fileId: a.receiptFileId, role: 'receipt' }] });
    if (created.replayed) {
      const [doc] = await tx.select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, created.id));
      return ok<IssueResult>({ docId: created.id, number: created.number, status: doc.status, replayed: true });
    }
    if (!needsApproval) return ok<IssueResult>({ docId: created.id, number: created.number, status: (await transitionMoneyDoc(tx, ctx, { docId: created.id, to: 'done' })).status, replayed: false });
    await requireApproval(tx, ctx, { subject: APPROVAL, subjectId: created.id, amount: a.amount, founderMin: Number.MAX_SAFE_INTEGER, steps: ['check'], data: { purpose: 'manager_expense' } });
    return ok<IssueResult>({ docId: created.id, number: created.number, status: 'awaiting_approval', replayed: false });
  }));
}

const decideSchema = z.object({ docId: uuid, step: z.enum(APPROVAL_STEPS), decision: z.enum(APPROVAL_DECISIONS), comment: z.string().trim().max(500).nullish() });

/** Шаг утверждения выдачи или расхода менеджера. Отказ — с причиной, документ закрывается; последний шаг проводит движение. */
export async function decideMainCashIssue(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<{ docId: Id; status: string }>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [doc] = await tx.select({ type: moneyDocs.type, status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, a.docId)).for('update');
    if (!doc || (doc.type !== 'main_cash_issue' && doc.type !== 'manager_expense')) return err('NOT_FOUND', 'money.err.docNotFound');
    if (doc.status !== 'awaiting_approval') return err('CONFLICT', 'money.err.docTransition');
    if (a.decision === 'rejected' && !reasonText.safeParse(a.comment).success) return err('VALIDATION', 'transfers.err.reasonShort');
    await recordApproval(tx, ctx, { subject: APPROVAL, subjectId: a.docId, step: a.step, decision: a.decision, comment: a.comment ?? null });
    if (a.decision === 'rejected') return ok({ docId: a.docId, status: (await transitionMoneyDoc(tx, ctx, { docId: a.docId, to: 'rejected', reason: a.comment })).status });
    const status = await settleMainCashIssue(tx, ctx, a.docId);
    if (status === 'done') await applyDebtPaymentOfDoc(tx, ctx, a.docId);
    return ok({ docId: a.docId, status });
  }));
}


type ShortageArgs = { transferId: Id; decision: 'write_off' | 'deduct'; comment?: string | null };

/** Решение по недостаче внутри транзакции (кнопка тревоги тоже сюда). Не недостача акта или уже решена — молча ничего, команда проверяет раньше. */
export async function decideTransferShortageInternal(tx: Tx, ctx: Ctx, a: ShortageArgs): Promise<{ transferId: Id; status: string } | null> {
  const [row] = await tx.select().from(cashTransfers).where(eq(cashTransfers.id, a.transferId)).for('update');
  if (!row || row.kind !== 'handover' || !row.shortageAmount || row.shortageStatus !== 'pending') return null;
  if (!can(ctx.actor, 'approval.final')) fail('FORBIDDEN', 'money.err.noOwnStep');
  await recordApproval(tx, ctx, { subject: 'transfer_shortage', subjectId: row.id, step: 'approve', decision: 'approved', comment: a.comment ?? a.decision });
  const [doc] = await tx.select().from(moneyDocs).where(eq(moneyDocs.id, row.moneyDocId));
  const from = await mainPlace(tx, ctx.now);
  const source = { kind: 'shift' as const, id: row.id };
  if (a.decision === 'write_off') {
    const articleId = await systemArticleId(tx, 'cash_shortage');
    if (!articleId) fail('NOT_FOUND', 'cash.err.shortageArticle');
    await postMoneyMovements(tx, ctx, { source, revision: 1, allowOverdraft: true,
      lines: [{ placeId: from, amountDelta: -row.shortageAmount, flow: 'expense', articleId, businessDate: doc.businessDate }] });
  } else {
    const manager = await managerPlace(tx, doc.authorUserId, ctx.now);
    await postMoneyMovements(tx, ctx, { source, revision: 1, allowOverdraft: true, lines: [
      { placeId: from, amountDelta: -row.shortageAmount, flow: 'transfer' }, { placeId: manager, amountDelta: row.shortageAmount, flow: 'transfer' }] });
    await addEmployeeDebtInternal(tx, ctx, { userId: doc.authorUserId, kind: 'shortage', amount: row.shortageAmount, source: { shiftId: row.id }, comment: a.comment ?? null });
  }
  await tx.update(cashTransfers).set({ shortageStatus: a.decision, shortageDecidedBy: ctx.actor.userId, shortageDecidedAt: ctx.now }).where(eq(cashTransfers.id, row.id));
  return { transferId: row.id, status: a.decision };
}

const shortageSchema = z.object({ transferId: uuid, decision: z.enum(['write_off', 'deduct']), comment: z.string().trim().max(500).nullish() });

/** Недостача по акту приёма (M-30): решает учредитель. «Списать» — расход из главной кассы; «Удержать» — долг менеджера, деньги числятся у него. */
export async function decideTransferShortage(ctx: Ctx, input: z.input<typeof shortageSchema>): Promise<Result<{ transferId: Id; status: string }>> {
  const parsed = shortageSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    if (!can(ctx.actor, 'approval.final')) return err('FORBIDDEN');
    const done = await decideTransferShortageInternal(tx, ctx, parsed.data);
    return done ? ok(done) : err('CONFLICT', 'transfers.err.shortageDecided');
  }));
}
