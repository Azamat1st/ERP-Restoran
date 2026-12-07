// Решения бухгалтера по строкам (M-54, M-56, M-57) и «Применить» правила к неразобранным (M-55).
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bankAccounts, bankLines } from '@/db/schema';
import { canWorkBank } from './access';
import { catchFailure, fail } from '@/domain/ledger/failure';
import type { MoneyFlow } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { recheckAccountBalances } from './balance';
import { applyDecision, lastDecision, loadLine, writeDecision, type BankLineRow, type DecisionLinks } from './lines';
import { findRecordedCandidates, lockRecordedMovement } from './recorded';
import { insertRule } from './rules';
import { applyClassified, buildEnv, classifyLine } from './upload';
import { IN_FLOWS, OUT_FLOWS, RULE_FLOWS } from './types';

const uuid = z.uuid('errors.field.invalid');
const decideSchema = z.object({
  lineId: uuid, decision: z.enum(['post', 'confirm', 'exclude', 'same', 'different', 'recorded', 'reopen']),
  /** «Уже учтён в ERP»: движение из подсказки «Похоже на уже введённое». */
  movementId: z.number().int().positive().optional(),
  flow: z.enum([...OUT_FLOWS, ...IN_FLOWS]).optional(), articleId: uuid.nullish(), incomeArticleId: uuid.nullish(), locationId: uuid.nullish(),
  links: z.object({ requestId: uuid.optional(), supplierId: uuid.optional(), customerId: uuid.optional(), employeeId: uuid.optional(), pairAccountId: uuid.optional(),
    allocations: z.array(z.object({ invoiceEntryId: uuid, amount: z.number().int().min(1) })).max(200).optional() }).optional(),
  saveRule: z.boolean().optional(),
});
export type DecideBankLineInput = z.input<typeof decideSchema>;
const OPEN = ['suggested', 'to_sort', 'possible_duplicate'];

/** Парная нога ручного перевода пишет движение на счёт другого ИП: нужно право на ИП пары (бух. по ИП — только свои; чужой — FORBIDDEN). */
async function assertPairAccess(tx: Tx, ctx: Ctx, pairAccountId: Id | undefined): Promise<void> {
  if (!pairAccountId) return;
  const [pair] = await tx.select({ legalEntityId: bankAccounts.legalEntityId }).from(bankAccounts).where(eq(bankAccounts.id, pairAccountId));
  if (!pair) fail('NOT_FOUND', 'bank.err.accountUnknown');
  if (!canWorkBank(ctx.actor, pair.legalEntityId)) fail('FORBIDDEN');
}

function validateManual(line: BankLineRow, flow: MoneyFlow | undefined, a: z.output<typeof decideSchema>): void {
  if (!flow) fail('VALIDATION', 'errors.field.required', { fields: { flow: 'errors.field.required' } });
  const okDir = line.direction === 'out' ? (OUT_FLOWS as readonly string[]).includes(flow) : (IN_FLOWS as readonly string[]).includes(flow);
  if (!okDir) fail('VALIDATION', 'bank.err.flowDirection');
  if (flow === 'other_income' && !a.incomeArticleId) fail('VALIDATION', 'bank.err.incomeArticleRequired', { fields: { incomeArticleId: 'errors.field.required' } });
  if (flow === 'expense' && !a.articleId && !a.links?.requestId) fail('VALIDATION', 'money.err.articleRequired');
  if (flow === 'salary_advance' && !a.links?.employeeId) fail('VALIDATION', 'bank.err.employeeRequired');
}

/** Вид подтверждённой подсказки: заявка или поставщик — оплата долга, покупатель — оплата от покупателя. */
const confirmedFlow = (links: DecisionLinks): MoneyFlow | undefined =>
  links.requestId || links.supplierId ? 'debt_payment' : links.customerId ? 'salom_payment' : undefined;

/**
 * «Уже учтён в ERP» (R47): строка исключается без движений, если движение всё ещё среди её похожих (живое, не занятое другой строкой);
 * иначе CONFLICT `bank.err.recordedGone`. Прежние движения строки (после снятия связи с заявкой) обращаются, как у любого «Исключено».
 */
async function markRecorded(tx: Tx, ctx: Ctx, line: BankLineRow, movementId: number): Promise<{ status: string }> {
  await lockRecordedMovement(tx, movementId);
  const found = await findRecordedCandidates(tx, line);
  if (!found.some((c) => c.movementId === movementId)) fail('CONFLICT', 'bank.err.recordedGone');
  return applyDecision(tx, ctx, line, { status: 'excluded', links: { recordedMovementId: movementId, noPost: true }, note: 'alreadyInErp' });
}

/**
 * «Вернуть к разбору»: только «Исключено · Уже учтён в ERP» (у такой строки движений нет — разворачивать нечего); иначе CONFLICT `bank.err.notReopenable`.
 * Проведённая строка (в том числе оплата покупателя) этим путём не открывается.
 */
async function reopenRecorded(tx: Tx, ctx: Ctx, line: BankLineRow, prev: { status: string; note: string | null }): Promise<{ status: string }> {
  if (prev.status !== 'excluded' || prev.note !== 'alreadyInErp') fail('CONFLICT', 'bank.err.notReopenable');
  return writeDecision(tx, ctx, line, { status: 'to_sort', note: 'recordedUndone' });
}

/**
 * Команда: решение по строке выписки. Только строки «Предложено / Разобрать / Возможный дубль»; «Вернуть к разбору» — только
 * «Исключено · Уже учтён в ERP». Чужое ИП — FORBIDDEN; закрытая неделя банка — CONFLICT `money.err.periodClosed` (общий `writeDecision`).
 */
export async function decideBankLine(ctx: Ctx, input: DecideBankLineInput): Promise<Result<{ status: string }>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (a.decision === 'recorded' && !a.movementId) return err('VALIDATION', 'errors.field.required', { fields: { movementId: 'errors.field.required' } });
  return catchFailure(() => withTx(async (tx) => {
    const line = await loadLine(tx, a.lineId);
    if (!line) return err('NOT_FOUND');
    if (!canWorkBank(ctx.actor, line.legalEntityId)) return err('FORBIDDEN');
    const prev = await lastDecision(tx, line.id);
    if (a.decision === 'reopen') {
      if (!prev) return err('CONFLICT', 'bank.err.notReopenable');
      const res = await reopenRecorded(tx, ctx, line, prev);
      await recheckAccountBalances(tx, ctx, line.bankAccountId);
      return ok(res);
    }
    if (!prev || !OPEN.includes(prev.status)) return err('CONFLICT', 'bank.err.alreadyDecided');
    const prevLinks = (prev.links ?? {}) as DecisionLinks;
    let res: { status: string };
    if (a.decision === 'recorded') res = await markRecorded(tx, ctx, line, a.movementId!);
    else if (a.decision === 'exclude') res = await applyDecision(tx, ctx, line, { status: 'excluded', note: 'manual' });
    else if (a.decision === 'same') res = await applyDecision(tx, ctx, line, { status: 'excluded', links: { duplicateOf: prevLinks.duplicateOf }, note: 'sameAsPrevious' });
    else if (a.decision === 'different') {
      const draft = await classifyLine(tx, ctx, line, await buildEnv(tx), { skipDuplicate: true });
      res = await applyClassified(tx, ctx, line, draft);
    } else {
      const links: DecisionLinks = a.decision === 'confirm' ? { ...prevLinks, ...a.links } : { ...a.links };
      const flow = (a.decision === 'confirm' ? (a.flow ?? confirmedFlow(links)) : a.flow) as MoneyFlow | undefined;
      if (a.decision === 'confirm' && !links.requestId && !links.supplierId && !links.customerId) return err('VALIDATION', 'bank.err.nothingToConfirm');
      if (!links.requestId && !(a.decision === 'confirm' && links.supplierId && !a.flow)) validateManual(line, flow, a);
      await assertPairAccess(tx, ctx, links.pairAccountId);
      res = await applyDecision(tx, ctx, line, { status: 'posted', flow, articleId: a.articleId ?? null, incomeArticleId: a.incomeArticleId ?? null, locationId: a.locationId ?? null, links });
      if (a.saveRule && flow && (RULE_FLOWS as readonly string[]).includes(flow) && (line.counterpartyInn || line.counterpartyName)) {
        await insertRule(tx, ctx, { idempotencyKey: `line-${line.id}`, matchInn: line.counterpartyInn, matchPayee: line.counterpartyInn ? null : line.counterpartyName, matchWords: null,
          flow: flow as (typeof RULE_FLOWS)[number], articleId: a.articleId ?? null, incomeArticleId: a.incomeArticleId ?? null, locationId: a.locationId ?? null, priority: 100, isActive: true });
      }
    }
    await recheckAccountBalances(tx, ctx, line.bankAccountId);
    return ok(res);
  }));
}

/** «Применить» правила к строкам «Разобрать» (M-55): совпавшие проводятся, остальные не трогаются. */
export async function applyRules(ctx: Ctx, input?: { legalEntityId?: Id }): Promise<Result<{ applied: number }>> {
  if (!canWorkBank(ctx.actor, input?.legalEntityId)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const env = await buildEnv(tx);
    const ids = await tx.select({ id: bankLines.id }).from(bankLines)
      .where(sql`(select d.status from bank_line_decisions d where d.line_id = ${bankLines.id} order by d.id desc limit 1) = 'to_sort'`);
    let applied = 0;
    const touched: Id[] = [];
    for (const { id } of ids) {
      const line = await loadLine(tx, id);
      if (!line || !canWorkBank(ctx.actor, line.legalEntityId) || (input?.legalEntityId && line.legalEntityId !== input.legalEntityId)) continue;
      const draft = await classifyLine(tx, ctx, line, { ...env, ownInns: new Set(), accountByNumber: new Map() }, { skipDuplicate: true });
      if (draft.status !== 'posted') continue;
      const done = await applyClassified(tx, ctx, line, draft);
      if (done.status === 'posted') { applied += 1; touched.push(line.bankAccountId); }
    }
    for (const accountId of new Set(touched)) await recheckAccountBalances(tx, ctx, accountId);
    return ok({ applied });
  }));
}
