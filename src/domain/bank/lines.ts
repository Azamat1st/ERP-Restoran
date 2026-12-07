// Решение по строке выписки: проведение движений, связь с заявкой и долгом, тревога «платёж без заявки». Статус строки = последнее решение.
import { desc, eq, sql } from 'drizzle-orm';
import { bankAccounts, bankLineDecisions, bankLines, employees, incomeArticles, legalEntities, paymentRequests, suppliers, type BankLineStatus } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { fail } from '@/domain/ledger/failure';
import { assertPeriodOpen, ensurePlace, postMoneyMovements, reverseMoneyMovements, type MoneyFlow, type MoneyLine } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { applyBankPayment, settleRequestByBankLine } from '@/domain/payables';
import { applyCustomerBankPayment } from '@/domain/sales';
import { weekStartOf } from './recon/week';
import { NO_REQUEST_FLOWS } from './types';

export type BankLineRow = typeof bankLines.$inferSelect;
export type DecisionLinks = { requestId?: Id; supplierId?: Id; customerId?: Id; employeeId?: Id; payrollMonth?: string; pairAccountId?: Id; allocations?: { invoiceEntryId: Id; amount: number }[]; duplicateOf?: Id; cancelledRequestId?: Id; candidateRequestIds?: Id[]; noPost?: boolean;
  /** «Уже учтён в ERP»: похожие движения при классификации и движение, с которым строка совпала по решению `recorded`. */
  recordedCandidateIds?: number[]; recordedMovementId?: number };
export type DecisionDraft = { status: BankLineStatus; flow?: MoneyFlow | null; articleId?: Id | null; incomeArticleId?: Id | null; locationId?: Id | null; links?: DecisionLinks | null; ruleId?: Id | null; note?: string | null };

export async function lastDecision(tx: Tx, lineId: Id) {
  const [d] = await tx.select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, lineId)).orderBy(desc(bankLineDecisions.id)).limit(1);
  return d ?? null;
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();
const sameName = (a: string | null | undefined, b: string | null | undefined) => { const x = norm(a); const y = norm(b); return x !== '' && y !== '' && (x.includes(y) || y.includes(x)); };

/** Сверка строки с заявкой (M-51): сумма, ИП, получатель и ИНН. Несовпадение — VALIDATION, строка остаётся несопоставленной. */
export async function verifyRequestForLine(tx: Tx, line: BankLineRow, requestId: Id) {
  const [row] = await tx.select().from(paymentRequests).where(eq(paymentRequests.id, requestId)).for('update');
  if (!row) fail('NOT_FOUND', 'payRequests.err.notFound');
  if (row.status === 'cancelled') fail('CONFLICT', 'bank.err.requestCancelled');
  if (row.status !== 'approved' && row.status !== 'sent') fail('CONFLICT', 'bank.err.requestNotPayable');
  const [supplier] = row.supplierId ? await tx.select({ inn: suppliers.inn, name: suppliers.name }).from(suppliers).where(eq(suppliers.id, row.supplierId)) : [];
  const bad: string[] = [];
  if (line.direction !== 'out' || row.amount !== line.amount) bad.push('amount');
  if (row.legalEntityId !== line.legalEntityId) bad.push('legalEntity');
  const wantInn = row.payeeInn ?? supplier?.inn ?? null;
  if (wantInn && line.counterpartyInn) { if (wantInn.trim() !== line.counterpartyInn.trim()) bad.push('inn'); }
  else if (!sameName(row.payeeName, line.counterpartyName) && !sameName(supplier?.name, line.counterpartyName)) bad.push('payee');
  if (bad.length > 0) fail('VALIDATION', 'bank.err.requestMismatch', { mismatch: bad });
  return row;
}

async function placeOf(tx: Tx, ctx: Ctx, accountId: Id, legalEntityId: Id) { return ensurePlace(tx, { kind: 'bank_account', refId: accountId, legalEntityId }, ctx.now); }

async function movementLines(tx: Tx, ctx: Ctx, line: BankLineRow, d: DecisionDraft): Promise<MoneyLine[]> {
  const own = await placeOf(tx, ctx, line.bankAccountId, line.legalEntityId);
  const delta = line.direction === 'out' ? -line.amount : line.amount;
  const base = { legalEntityId: line.legalEntityId, businessDate: line.date };
  if (d.flow === 'transfer') {
    if (d.links?.noPost) return [];
    let other: Id;
    if (d.links?.pairAccountId) {
      const [acc] = await tx.select({ le: bankAccounts.legalEntityId }).from(bankAccounts).where(eq(bankAccounts.id, d.links.pairAccountId));
      if (!acc) fail('NOT_FOUND', 'bank.err.accountUnknown');
      other = await placeOf(tx, ctx, d.links.pairAccountId, acc.le);
    } else other = await ensurePlace(tx, { kind: 'main_cash' }, ctx.now);
    return [{ ...base, placeId: own, amountDelta: delta, flow: 'transfer' }, { ...base, placeId: other, amountDelta: -delta, flow: 'transfer' }];
  }
  return [{ ...base, placeId: own, amountDelta: delta, flow: d.flow!, articleId: d.flow === 'other_income' ? (d.incomeArticleId ?? null) : (d.articleId ?? null), locationId: d.locationId ?? null, supplierId: d.links?.supplierId ?? null,
    employeeId: d.links?.employeeId ?? null, payrollMonth: d.flow === 'salary_advance' ? (d.links?.payrollMonth ?? line.date.slice(0, 7)) : null }];
}

/** Записывает решение; «проведено» пишет движения (ревизия +1, прежние обращаются), «исключено» без связей обращает прежние. */
export async function writeDecision(tx: Tx, ctx: Ctx, line: BankLineRow, d: DecisionDraft): Promise<{ status: BankLineStatus }> {
  await assertPeriodOpen(tx, 'bank_week', 'all', weekStartOf(line.date)); // неделя закрыта — задним числом не разносим
  const prev = await lastDecision(tx, line.id);
  const prevRev = prev?.revision ?? 0;
  let revision = prevRev;
  const moves = d.status === 'posted' || (d.status === 'excluded' && d.flow === 'transfer');
  const source = { kind: 'bank_line' as const, id: line.id };
  if (moves) {
    const lines = await movementLines(tx, ctx, line, d);
    if (lines.length > 0) {
      if (prevRev > 0) await reverseMoneyMovements(tx, { now: ctx.now }, { source, revision: prevRev });
      revision = prevRev + 1;
      await postMoneyMovements(tx, { now: ctx.now }, { source, revision, lines, allowOverdraft: true }); // банк уже провёл платёж: «в минус» по учёту — не запрет
    }
  } else if (d.status === 'excluded' && prevRev > 0) await reverseMoneyMovements(tx, { now: ctx.now }, { source, revision: prevRev });
  await tx.insert(bankLineDecisions).values({ lineId: line.id, status: d.status, flow: d.flow ?? null, articleId: d.articleId ?? null, incomeArticleId: d.incomeArticleId ?? null, locationId: d.locationId ?? null,
    links: d.links ?? null, ruleId: d.ruleId ?? null, revision, decidedBy: ctx.actor.userId, note: d.note ?? null, at: ctx.now });
  return { status: d.status };
}

const alertKey = (lineId: Id) => `payment_without_request:${lineId}`;

export async function raiseWithoutRequest(tx: Tx, ctx: Ctx, line: BankLineRow, reasonKey: string): Promise<void> {
  const [le] = await tx.select({ name: legalEntities.name }).from(legalEntities).where(eq(legalEntities.id, line.legalEntityId));
  await raise(tx, { type: 'payment_without_request', dedupeKey: alertKey(line.id), at: ctx.now,
    data: { date: line.date, amount: line.amount, payee: line.counterpartyName ?? '—', inn: line.counterpartyInn ?? '—', purpose: line.purpose ?? '—', entity: le?.name ?? '—', reason: reasonKey } });
}

/** M-57: аванс с карты — только официальному сотруднику своего ИП; M-54: поступление «прочий доход» — со статьёй дохода. */
async function checkSpecialFlow(tx: Tx, line: BankLineRow, d: DecisionDraft): Promise<void> {
  if (d.flow === 'salary_advance') {
    const [emp] = d.links?.employeeId ? await tx.select({ employment: employees.employment, employer: employees.employerLegalEntityId }).from(employees).where(eq(employees.id, d.links.employeeId)) : [];
    if (!emp) fail('VALIDATION', 'bank.err.employeeRequired', { fields: { employeeId: 'errors.field.required' } });
    if (emp.employment !== 'official' || emp.employer !== line.legalEntityId) fail('VALIDATION', 'bank.err.advanceOfficialOnly', { fields: { employeeId: 'bank.err.advanceOfficialOnly' } });
  }
  if (d.flow === 'other_income') {
    if (!d.incomeArticleId) fail('VALIDATION', 'bank.err.incomeArticleRequired', { fields: { incomeArticleId: 'errors.field.required' } });
    const [art] = await tx.select({ id: incomeArticles.id }).from(incomeArticles).where(eq(incomeArticles.id, d.incomeArticleId));
    if (!art) fail('VALIDATION', 'errors.field.invalid', { fields: { incomeArticleId: 'errors.field.invalid' } });
  }
}

/**
 * Проводит решение со связями: заявка (после сверки), поставщик без заявки, обычный вид. Платёж без заявки (кроме исключений M-58) — тревога.
 * Внутренняя: права проверяет вызывающий.
 */
export async function applyDecision(tx: Tx, ctx: Ctx, line: BankLineRow, d: DecisionDraft): Promise<{ status: BankLineStatus }> {
  let draft = d;
  let hasRequest = false;
  if (d.status === 'posted' && d.links?.requestId) {
    const req = await verifyRequestForLine(tx, line, d.links.requestId);
    await settleRequestByBankLine(tx, ctx, { requestId: req.id, lineId: line.id });
    hasRequest = true;
    draft = req.supplierId
      ? { ...d, flow: 'debt_payment', links: { ...d.links, supplierId: req.supplierId } }
      : { ...d, flow: 'expense', articleId: req.articleId ?? d.articleId ?? null, locationId: req.locationId ?? d.locationId ?? null };
    if (!req.supplierId && !draft.articleId) fail('VALIDATION', 'money.err.articleRequired');
  } else if (d.status === 'posted' && d.flow === 'debt_payment') {
    if (!d.links?.supplierId) fail('VALIDATION', 'bank.err.supplierRequired');
    await applyBankPayment(tx, ctx, { lineId: line.id, supplierId: d.links.supplierId, legalEntityId: line.legalEntityId, amount: line.amount, allocations: d.links.allocations ?? null });
  } else if (d.status === 'posted' && d.flow === 'salom_payment') {
    // Оплата от покупателя гасит его долг днём, когда деньги пришли, — датой строки выписки (решение 17 части A2B).
    if (!d.links?.customerId) fail('VALIDATION', 'bank.err.customerRequired', { fields: { customerId: 'errors.field.required' } });
    await applyCustomerBankPayment(tx, ctx, { lineId: line.id, customerId: d.links.customerId, amount: line.amount, businessDate: line.date });
  }
  if (d.status === 'posted') await checkSpecialFlow(tx, line, d);
  const res = await writeDecision(tx, ctx, line, draft);
  if (draft.status === 'posted') {
    if (hasRequest) await autoClose(tx, { dedupeKey: alertKey(line.id), reasonKey: 'bank.alert.linked', at: ctx.now });
    else if (!NO_REQUEST_FLOWS.includes(draft.flow as MoneyFlow)) await raiseWithoutRequest(tx, ctx, line, 'noRequest');
  }
  return res;
}

export async function loadLine(tx: Tx, lineId: Id): Promise<BankLineRow | null> {
  const [line] = await tx.select().from(bankLines).where(eq(bankLines.id, lineId)).for('update');
  return line ?? null;
}

export const latestDecisionIdSql = sql`(select max(d.id) from bank_line_decisions d where d.line_id = ${bankLines.id})`;
