// Загрузка выписки (M-53): ИП и счёт — по номеру счёта; пересечение выписок не задваивает строки; после загрузки — классификация и баланс (M-59).
import { createHash } from 'node:crypto';
import { and, eq, lt, max, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bankAccounts, bankLines, bankStatements, paymentRequests, suppliers } from '@/db/schema';
import { checkStatementBalance } from './balance';
import { closeCoveredStatementAlerts } from './due';
import { canWorkBank } from './access';
import { DomainFailure, catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, withTx, type Tx } from '@/domain/platform';
import { customerIdByInn } from '@/domain/sales';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { parse1CStatements } from './parse1c';
import { parseStatementXlsx } from './parseXlsx';
import { TABLE_MAPPING_SCHEMA, parseStatementTable, type TableMapping, type TableMeta } from './table';
import { loadRules, matchRule, type BankRule } from './rules';
import { applyDecision, raiseWithoutRequest, writeDecision, type BankLineRow, type DecisionDraft } from './lines';
import { findRecordedCandidates } from './recorded';
import { RULE_FLOWS, type ParsedStatement, type StatementFormat } from './types';

export type StatementUpload = { statementId: Id; added: number; skipped: number; gaps: { from: string; to: string }[]; replayed: boolean; balanceDiff: number | null };
/** `skipped` — строки, что уже были (дубли); `skippedRows` — строки файла, не ставшие платежами (итоги, пустые и нулевые суммы; у таблицы CSV/TSV, иначе 0). */
export type UploadResult = StatementUpload & { statementIds: Id[]; skippedRows: number };

const DAY_MS = 86_400_000;
const dayNum = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS;
const isoOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const PAIR_DAYS = 3;
const ACCOUNT_ID = z.uuid();

/** Хеш строки; `ordinal` — порядковый номер среди одинаковых строк этого файла (две комиссии по 50 ₽ за день без номера — две строки, а не одна). */
export const lineHashOf = (accountNumber: string, l: { date: string; docNumber: string | null; amount: number; direction: string; inn: string | null }, ordinal = 0) =>
  createHash('sha256').update([accountNumber, l.date, l.docNumber ?? '', l.amount, l.direction, l.inn ?? '', ordinal].join('|')).digest('hex');

function withOrdinals<T extends { date: string; docNumber: string | null; amount: number; direction: string; inn: string | null }>(lines: T[]): { line: T; ordinal: number }[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const key = [line.date, line.docNumber ?? '', line.amount, line.direction, line.inn ?? ''].join('|');
    const ordinal = seen.get(key) ?? 0;
    seen.set(key, ordinal + 1);
    return { line, ordinal };
  });
}

type Env = { rules: BankRule[]; accountByNumber: Map<string, { id: Id; legalEntityId: Id }> };

async function pairAlreadyPosted(tx: Tx, line: BankLineRow, pairAccountId: Id): Promise<boolean> {
  const rows = await tx.execute(sql`select 1 from bank_lines l2 where l2.bank_account_id = ${pairAccountId} and l2.direction <> ${line.direction} and l2.amount = ${line.amount}
    and abs(l2.date::date - ${line.date}::date) <= ${PAIR_DAYS} and (select d.status || ':' || d.revision from bank_line_decisions d where d.line_id = l2.id order by d.id desc limit 1) = 'excluded:1' limit 1`);
  return rows.rows.length > 0;
}

/** Строка уже введена в ERP вручную (R47): «Предложено» с похожими движениями — ни правило, ни подсказка ниже не проводят её второй раз. */
async function recordedDraft(tx: Tx, line: BankLineRow): Promise<DecisionDraft | null> {
  const found = await findRecordedCandidates(tx, line);
  return found.length > 0 ? { status: 'suggested', links: { recordedCandidateIds: found.map((c) => c.movementId) } } : null;
}

/**
 * Первое подходящее решение для новой строки: пара между своими ИП → «Исключено» (перевод, уже введённый в ERP, → «Предложено»); живая заявка (у списаний) → «Предложено»;
 * уже введённое в ERP → «Предложено»; правило → «Разнесено»; поставщик или покупатель → «Предложено»; иначе «Разобрать».
 */
export async function classifyLine(tx: Tx, ctx: Ctx, line: BankLineRow, env: Env, opts: { skipDuplicate?: boolean } = {}): Promise<DecisionDraft> {
  if (!opts.skipDuplicate) {
    // ИНН сравнивается, только если он есть у обеих строк: таблица банка без колонки ИНН и 1С или xlsx с ИНН несут один платёж (в любом порядке загрузки)
    const sameInn = line.counterpartyInn ? sql`and (coalesce(counterparty_inn, '') = '' or counterparty_inn = ${line.counterpartyInn})` : sql``;
    const dup = await tx.execute(sql`select id from bank_lines where id <> ${line.id} and bank_account_id = ${line.bankAccountId} and date = ${line.date} and amount = ${line.amount}
      and direction = ${line.direction} ${sameInn} and exists (select 1 from bank_line_decisions d where d.line_id = bank_lines.id) order by created_at limit 1`);
    if (dup.rows[0]) return { status: 'possible_duplicate', links: { duplicateOf: String(dup.rows[0].id) } };
  }
  const pair = line.counterpartyAccount ? env.accountByNumber.get(line.counterpartyAccount) : undefined;
  // пара на счёт чужого ИП автору недоступна (как в ручной ветке): без права строка пары не получает и разбирается дальше, загрузка не отказывает
  if (pair && pair.id !== line.bankAccountId && canWorkBank(ctx.actor, pair.legalEntityId)) {
    // перевод между ИП уже ввели в ERP вручную: пара провела бы его второй раз (±2X) — «Предложено» с переводом-кандидатом
    const transfers = (await findRecordedCandidates(tx, line)).filter((c) => c.flow === 'transfer');
    if (transfers.length > 0) return { status: 'suggested', links: { recordedCandidateIds: transfers.map((c) => c.movementId) } };
    return { status: 'excluded', flow: 'transfer', links: { pairAccountId: pair.id, noPost: await pairAlreadyPosted(tx, line, pair.id) }, note: 'pair' };
  }
  const rule = matchRule(line, env.rules);
  const ruleDraft = (): DecisionDraft | null => rule && (RULE_FLOWS as readonly string[]).includes(rule.flow)
    ? { status: 'posted', flow: rule.flow as DecisionDraft['flow'], articleId: rule.articleId, incomeArticleId: rule.incomeArticleId, locationId: rule.locationId, ruleId: rule.id } : null;
  if (line.direction !== 'out') {
    const recorded = await recordedDraft(tx, line);
    if (recorded) return recorded;
    // ИНН действующего покупателя подсказывает «Оплату от покупателя»; правило с этим видом проводит строку, только если покупатель найден.
    const customerId = await customerIdByInn(tx, line.counterpartyInn);
    const byRule = ruleDraft();
    if (byRule?.flow === 'salom_payment') return customerId ? { ...byRule, links: { customerId } } : { status: 'to_sort' };
    return byRule ?? (customerId ? { status: 'suggested', flow: 'salom_payment', links: { customerId } } : { status: 'to_sort' });
  }
  const requests = await tx.select({ id: paymentRequests.id, status: paymentRequests.status, payeeInn: paymentRequests.payeeInn, payeeName: paymentRequests.payeeName, sentAt: paymentRequests.sentAt, paidLineId: paymentRequests.paidLineId,
    sInn: suppliers.inn }).from(paymentRequests).leftJoin(suppliers, eq(suppliers.id, paymentRequests.supplierId))
    .where(and(eq(paymentRequests.legalEntityId, line.legalEntityId), eq(paymentRequests.amount, line.amount))).orderBy(paymentRequests.createdAt);
  const same = (r: (typeof requests)[number]) => { const inn = r.payeeInn ?? r.sInn; return inn && line.counterpartyInn ? inn.trim() === line.counterpartyInn.trim()
    : (line.counterpartyName ?? '').toLowerCase().includes(r.payeeName.toLowerCase()) || r.payeeName.toLowerCase().includes((line.counterpartyName ?? '#').toLowerCase()); };
  // Живая заявка с той же суммой, получателем и ИНН сильнее правила разноса: платёж по заявке должен погасить её, а не уйти расходом.
  const liveRequests = requests.filter((r) => (r.status === 'approved' || r.status === 'sent') && same(r));
  if (liveRequests.length > 0) return { status: 'suggested', links: { requestId: liveRequests[0].id, candidateRequestIds: liveRequests.map((r) => r.id) } };
  const recorded = await recordedDraft(tx, line);
  if (recorded) return recorded;
  const byRule = ruleDraft();
  if (byRule) return byRule;
  const cancelled = requests.find((r) => r.status === 'cancelled' && r.sentAt && !r.paidLineId && same(r));
  if (cancelled) { await raiseWithoutRequest(tx, ctx, line, 'cancelledRequest'); return { status: 'to_sort', links: { cancelledRequestId: cancelled.id } }; }
  if (line.counterpartyInn) {
    const [s] = await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.inn, line.counterpartyInn)).limit(1);
    if (s) return { status: 'suggested', links: { supplierId: s.id } };
  }
  return { status: 'to_sort' };
}

/** Применяет решение классификации; автопроведение, которое не удалось (закрытый день, статья), не рушит загрузку — строка уходит к разбору. */
export async function applyClassified(tx: Tx, ctx: Ctx, line: BankLineRow, d: DecisionDraft): Promise<DecisionDraft> {
  if (d.status !== 'posted' && !(d.status === 'excluded' && d.flow === 'transfer')) { await writeDecision(tx, ctx, line, d); return d; }
  try { await tx.transaction((sp) => applyDecision(sp as unknown as Tx, ctx, line, d)); return d; } catch (e) {
    if (!(e instanceof DomainFailure)) throw e;
    const fallback: DecisionDraft = { status: 'to_sort', note: 'autoPostFailed' };
    await writeDecision(tx, ctx, line, fallback);
    return fallback;
  }
}

export async function buildEnv(tx: Tx): Promise<Env> {
  const accounts = await tx.select({ id: bankAccounts.id, number: bankAccounts.accountNumber, le: bankAccounts.legalEntityId }).from(bankAccounts);
  return { rules: await loadRules(tx), accountByNumber: new Map(accounts.map((a) => [a.number, { id: a.id, legalEntityId: a.le }])) };
}

async function storeOne(tx: Tx, ctx: Ctx, p: ParsedStatement, acc: { id: Id; legalEntityId: Id }, format: StatementFormat, sha: string, fileName: string | null, env: Env, tableMeta: TableMeta | null): Promise<StatementUpload> {
  const sameFile = () => tx.select({ id: bankStatements.id }).from(bankStatements).where(and(eq(bankStatements.bankAccountId, acc.id), eq(bankStatements.fileSha, sha)));
  const replay = (statementId: Id): StatementUpload => ({ statementId, added: 0, skipped: p.lines.length, gaps: [], replayed: true, balanceDiff: null });
  const [existing] = await sameFile();
  if (existing) return replay(existing.id);
  const [prevEnd] = await tx.select({ to: max(bankStatements.periodTo) }).from(bankStatements).where(and(eq(bankStatements.bankAccountId, acc.id), lt(bankStatements.periodTo, p.periodFrom)));
  const gaps = prevEnd?.to && dayNum(p.periodFrom) - dayNum(prevEnd.to) > 1 ? [{ from: isoOf(dayNum(prevEnd.to) + 1), to: isoOf(dayNum(p.periodFrom) - 1) }] : [];
  const [st] = await tx.insert(bankStatements).values({ bankAccountId: acc.id, legalEntityId: acc.legalEntityId, periodFrom: p.periodFrom, periodTo: p.periodTo, opening: p.opening, totalIn: p.totalIn,
    totalOut: p.totalOut, closing: p.closing, format, fileSha: sha, fileName, tableMeta, uploadedBy: ctx.actor.userId, createdAt: ctx.now })
    .onConflictDoNothing({ target: [bankStatements.bankAccountId, bankStatements.fileSha] }).returning();
  // двойное нажатие: тот же файл записал соседний запрос, пока этот ждал его коммита, — тот же ответ, что у повтора
  if (!st) return replay((await sameFile())[0].id);
  const fresh = p.lines.length === 0 ? [] : await tx.insert(bankLines).values(withOrdinals(p.lines).map(({ line: l, ordinal }) => ({ statementId: st.id, bankAccountId: acc.id, legalEntityId: acc.legalEntityId, lineHash: lineHashOf(p.accountNumber, l, ordinal),
    date: l.date, docNumber: l.docNumber, direction: l.direction, amount: l.amount, counterpartyName: l.name, counterpartyInn: l.inn, counterpartyAccount: l.account, purpose: l.purpose, createdAt: ctx.now })))
    .onConflictDoNothing({ target: bankLines.lineHash }).returning();
  for (const line of [...fresh].sort((a, b) => a.date.localeCompare(b.date) || (a.docNumber ?? '').localeCompare(b.docNumber ?? ''))) {
    await applyClassified(tx, ctx, line, await classifyLine(tx, ctx, line, env));
  }
  const sumOf = (dir: 'in' | 'out') => p.lines.filter((l) => l.direction === dir).reduce((s, l) => s + l.amount, 0);
  const linesDiff = p.totalIn !== null && p.totalOut !== null ? (sumOf('in') - p.totalIn) - (sumOf('out') - p.totalOut) : 0;
  const { diff: balanceDiff } = await checkStatementBalance(tx, ctx, st, linesDiff);
  await closeCoveredStatementAlerts(tx, ctx, acc.id);
  return { statementId: st.id, added: fresh.length, skipped: p.lines.length - fresh.length, gaps, replayed: false, balanceDiff };
}

/**
 * Команда: файл выписки (1С .txt, xlsx по шаблону или таблица CSV/TSV) → строки. Чужой или неизвестный счёт — отказ, ничего не пишется.
 * Тот же файл (sha256) — тот же результат с `replayed: true`. Для xlsx и таблицы счёт называет `accountId` (чужое ИП — FORBIDDEN),
 * для таблицы ещё и `mapping`: сервер разбирает файл заново тем же `parseStatementTable` и верит только себе.
 */
export async function uploadStatement(ctx: Ctx, input: { bytes: Uint8Array; format: StatementFormat; fileName?: string | null; accountId?: Id | null; mapping?: TableMapping | null }): Promise<Result<UploadResult>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  let parsed: ParsedStatement[];
  let tableMeta: TableMeta | null = null;
  let skippedRows = 0;
  if (input.format === '1c') { const r = parse1CStatements(input.bytes); if (!r.ok) return r; parsed = r.data; } else {
    if (!input.accountId) return err('VALIDATION', 'bank.err.accountRequired');
    const [acc] = ACCOUNT_ID.safeParse(input.accountId).success ? await (await import('@/db/client')).getDb().select({ n: bankAccounts.accountNumber, le: bankAccounts.legalEntityId }).from(bankAccounts).where(eq(bankAccounts.id, input.accountId)) : [];
    if (!acc) return err('VALIDATION', 'bank.err.accountUnknown');
    if (!canWorkBank(ctx.actor, acc.le)) return err('FORBIDDEN');
    if (input.format === 'xlsx') { const r = await parseStatementXlsx(input.bytes, acc.n); if (!r.ok) return r; parsed = [r.data]; } else {
      const mapping = TABLE_MAPPING_SCHEMA.safeParse(input.mapping);
      if (!mapping.success) return err('VALIDATION', 'bank.err.mappingRequired');
      const r = parseStatementTable(input.bytes, acc.n, mapping.data); if (!r.ok) return r;
      parsed = [r.data.statement]; tableMeta = r.data.meta; skippedRows = r.data.skipped;
    }
  }
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  return catchFailure(() => withTx(async (tx) => {
    const env = await buildEnv(tx);
    const accounts = parsed.map((p) => {
      const acc = env.accountByNumber.get(p.accountNumber);
      if (!acc || !canWorkBank(ctx.actor, acc.legalEntityId)) fail('VALIDATION', 'bank.err.accountUnknown', { number: p.accountNumber });
      return acc;
    });
    const parts: StatementUpload[] = [];
    for (const [i, p] of parsed.entries()) parts.push(await storeOne(tx, ctx, p, accounts[i], input.format, sha, input.fileName ?? null, env, tableMeta));
    return ok<UploadResult>({ statementId: parts[0].statementId, statementIds: parts.map((x) => x.statementId), added: parts.reduce((s, x) => s + x.added, 0), skipped: parts.reduce((s, x) => s + x.skipped, 0), skippedRows,
      gaps: parts.flatMap((x) => x.gaps), replayed: parts.every((x) => x.replayed), balanceDiff: parts.find((x) => x.balanceDiff !== null)?.balanceDiff ?? null });
  }));
}
