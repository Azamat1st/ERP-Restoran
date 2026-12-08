// Чтение банка: строки со статусом (последнее решение), выписки. Область — свои ИП: `can('bank.work', { legalEntityId })`.
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { bankAccounts, bankLineDecisions, bankLines, bankStatements, expenseArticles, incomeArticles, paymentRequests, suppliers, type BankLineStatus } from '@/db/schema';
import { bankScopeIds, canWorkBank } from './access';
import { err, ok } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { latestDecisionIdSql } from './lines';
import { moneyScope } from '@/domain/money';
import { candidateFor, describeMovements, recordedCandidatesByLine, type RecordedCandidate } from './recorded';
import { TABLE_META_SCHEMA, type SavedTableMapping } from './table';

export type BankLineView = { id: Id; date: string; direction: 'in' | 'out'; amount: number; counterpartyName: string | null; counterpartyInn: string | null; purpose: string | null;
  accountNumber: string; legalEntityId: Id; status: BankLineStatus; flow: string | null; articleId: Id | null; incomeArticleId: Id | null; locationId: Id | null; links: Record<string, unknown> | null;
  /** Причина решения (`pair`, `ownInn`, `sameAsPrevious`, `manual`…): у «Исключено» — почему. */
  note: string | null;
  /** Что предложено: заявки-кандидаты (номер, получатель, сумма) или поставщик — чтобы «Подтвердить» было осознанным. */
  suggestion: { requests: { id: Id; number: string; payee: string; amount: number }[]; supplier: string | null } | null;
  /**
   * «Похоже на уже введённое»: у открытой строки — живые похожие движения (пересчёт при чтении: документ, введённый после выписки, тоже виден).
   * Вне области `{all}` — без контрагента, причины, автора и получателя (`candidateFor`).
   */
  recorded: RecordedCandidate[];
  /** У «Исключено · Уже учтён в ERP» — движение, с которым строка совпала. */
  recordedAs: RecordedCandidate | null };

const OPEN_STATUSES: readonly BankLineStatus[] = ['suggested', 'to_sort', 'possible_duplicate'];

export async function listBankLines(ctx: Ctx, input: { statuses?: BankLineStatus[]; legalEntityId?: Id; limit?: number } = {}): Promise<Result<BankLineView[]>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  const scope = bankScopeIds(ctx.actor);
  const conds = [scope ? (scope.length ? inArray(bankLines.legalEntityId, [...scope]) : sql`false`) : undefined, input.legalEntityId ? eq(bankLines.legalEntityId, input.legalEntityId) : undefined,
    input.statuses?.length ? inArray(bankLineDecisions.status, input.statuses) : undefined].filter((c) => c !== undefined);
  const rows = await getDb().select({ l: bankLines, d: bankLineDecisions, number: bankAccounts.accountNumber }).from(bankLines)
    .innerJoin(bankAccounts, eq(bankAccounts.id, bankLines.bankAccountId))
    .innerJoin(bankLineDecisions, eq(bankLineDecisions.id, latestDecisionIdSql))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(bankLines.date), desc(bankLines.createdAt)).limit(input.limit ?? 300);
  const visible = rows.filter((r) => canWorkBank(ctx.actor, r.l.legalEntityId));
  const linkOf = (r: (typeof visible)[number]) => (r.d.links ?? {}) as { requestId?: Id; candidateRequestIds?: Id[]; supplierId?: Id };
  const requestIds = [...new Set(visible.filter((r) => r.d.status === 'suggested').flatMap((r) => [...(linkOf(r).candidateRequestIds ?? []), ...(linkOf(r).requestId ? [linkOf(r).requestId!] : [])]))];
  const supplierIds = [...new Set(visible.filter((r) => r.d.status === 'suggested').flatMap((r) => (linkOf(r).supplierId ? [linkOf(r).supplierId!] : [])))];
  const reqs = requestIds.length ? await getDb().select({ id: paymentRequests.id, number: paymentRequests.number, payee: paymentRequests.payeeName, amount: paymentRequests.amount }).from(paymentRequests).where(inArray(paymentRequests.id, requestIds)) : [];
  const sups = supplierIds.length ? await getDb().select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, supplierIds)) : [];
  const recorded = await recordedCandidatesByLine(getDb(), visible.filter((r) => OPEN_STATUSES.includes(r.d.status)).map((r) => r.l.id));
  const recordedIdOf = (r: (typeof visible)[number]) => (r.d.status === 'excluded' && r.d.note === 'alreadyInErp' ? Number((r.d.links as { recordedMovementId?: number } | null)?.recordedMovementId) : NaN);
  const matched = await describeMovements(getDb(), visible.map(recordedIdOf).filter((id) => !Number.isNaN(id)));
  const money = moneyScope(ctx.actor);
  const shown = (c: RecordedCandidate | undefined) => (c ? candidateFor(money, c) : null);
  return ok(visible.map((r) => {
    const l = linkOf(r);
    const ids = [...new Set([...(l.requestId ? [l.requestId] : []), ...(l.candidateRequestIds ?? [])])];
    const suggestion = r.d.status === 'suggested' ? { requests: reqs.filter((q) => ids.includes(q.id)), supplier: sups.find((x) => x.id === l.supplierId)?.name ?? null } : null;
    return { id: r.l.id, date: r.l.date, direction: r.l.direction, amount: r.l.amount, counterpartyName: r.l.counterpartyName,
      counterpartyInn: r.l.counterpartyInn, purpose: r.l.purpose, accountNumber: r.number, legalEntityId: r.l.legalEntityId, status: r.d.status, flow: r.d.flow, articleId: r.d.articleId, incomeArticleId: r.d.incomeArticleId,
      locationId: r.d.locationId, links: (r.d.links as Record<string, unknown> | null), note: r.d.note, suggestion,
      recorded: (recorded.get(r.l.id) ?? []).map((c) => candidateFor(money, c)), recordedAs: shown(matched.get(recordedIdOf(r))) };
  }));
}

/** Сколько строк в каждом статусе (по последнему решению) — для счётчиков вкладок; область — свои ИП. */
export async function countBankLines(ctx: Ctx): Promise<Result<Record<BankLineStatus, number>>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  const scope = bankScopeIds(ctx.actor);
  const rows = await getDb().select({ status: bankLineDecisions.status, n: sql<number>`count(*)::int` }).from(bankLines)
    .innerJoin(bankLineDecisions, eq(bankLineDecisions.id, latestDecisionIdSql))
    .where(scope ? (scope.length ? inArray(bankLines.legalEntityId, [...scope]) : sql`false`) : undefined).groupBy(bankLineDecisions.status);
  const counts: Record<BankLineStatus, number> = { posted: 0, suggested: 0, to_sort: 0, possible_duplicate: 0, excluded: 0 };
  for (const r of rows) counts[r.status] = r.n;
  return ok(counts);
}

export type StatementView = { id: Id; accountNumber: string; bank: string; legalEntityId: Id; periodFrom: string; periodTo: string; opening: number | null; closing: number | null; totalIn: number | null; totalOut: number | null; fileName: string | null };

export async function listStatements(ctx: Ctx, input: { limit?: number } = {}): Promise<Result<StatementView[]>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  const scope = bankScopeIds(ctx.actor);
  const rows = await getDb().select({ s: bankStatements, number: bankAccounts.accountNumber, bank: bankAccounts.bank }).from(bankStatements)
    .innerJoin(bankAccounts, eq(bankAccounts.id, bankStatements.bankAccountId)).where(scope ? (scope.length ? inArray(bankStatements.legalEntityId, [...scope]) : sql`false`) : undefined).orderBy(desc(bankStatements.periodTo), desc(bankStatements.createdAt)).limit(input.limit ?? 100);
  return ok(rows.filter((r) => canWorkBank(ctx.actor, r.s.legalEntityId)).map((r) => ({ id: r.s.id, accountNumber: r.number, bank: r.bank, legalEntityId: r.s.legalEntityId,
    periodFrom: r.s.periodFrom, periodTo: r.s.periodTo, opening: r.s.opening, closing: r.s.closing, totalIn: r.s.totalIn, totalOut: r.s.totalOut, fileName: r.s.fileName })));
}

export type StatementGap = { accountNumber: string; bank: string; from: string; to: string };
const DAY_MS = 86_400_000;
const dayNum = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS;
const isoOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** «Нет выписки за …»: дни между загруженными выписками одного счёта, не покрытые ни одной. */
export async function listStatementGaps(ctx: Ctx): Promise<Result<StatementGap[]>> {
  const res = await listStatements(ctx, { limit: 1000 });
  if (!res.ok) return res;
  const byAccount = new Map<string, StatementView[]>();
  for (const s of res.data) byAccount.set(s.accountNumber, [...(byAccount.get(s.accountNumber) ?? []), s]);
  const gaps: StatementGap[] = [];
  for (const [accountNumber, list] of byAccount) {
    let covered: string | null = null;
    for (const s of [...list].sort((a, b) => a.periodFrom.localeCompare(b.periodFrom))) {
      if (covered && dayNum(s.periodFrom) - dayNum(covered) > 1) gaps.push({ accountNumber, bank: s.bank, from: isoOf(dayNum(covered) + 1), to: isoOf(dayNum(s.periodFrom) - 1) });
      if (!covered || s.periodTo > covered) covered = s.periodTo;
    }
  }
  return ok(gaps.sort((a, b) => b.from.localeCompare(a.from)));
}


/** Последнее сопоставление таблицы CSV/TSV каждого счёта в области: форма загрузки подставляет его, если заголовки нового файла те же. */
export async function listTableMappings(ctx: Ctx): Promise<Result<Map<Id, SavedTableMapping>>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  const scope = bankScopeIds(ctx.actor);
  const rows = await getDb().selectDistinctOn([bankStatements.bankAccountId], { accountId: bankStatements.bankAccountId, legalEntityId: bankStatements.legalEntityId, meta: bankStatements.tableMeta })
    .from(bankStatements)
    .where(and(eq(bankStatements.format, 'table'), isNotNull(bankStatements.tableMeta), scope ? (scope.length ? inArray(bankStatements.legalEntityId, [...scope]) : sql`false`) : undefined))
    .orderBy(bankStatements.bankAccountId, desc(bankStatements.createdAt), desc(bankStatements.periodTo));
  const saved = new Map<Id, SavedTableMapping>();
  for (const r of rows) {
    const meta = TABLE_META_SCHEMA.safeParse(r.meta);
    if (meta.success && canWorkBank(ctx.actor, r.legalEntityId)) saved.set(r.accountId, { headers: meta.data.headers, mapping: meta.data.mapping });
  }
  return ok(saved);
}

export type BankArticleOption = { id: Id; name: string; systemCode: string | null };

/**
 * Статьи для разноса строк и правил разноса (A11): расходы — все действующие; доходы — действующие, у бух. по ИП — без статей чужих ИП.
 * Справочник денег (`money.articles.view`) бухгалтеру по ИП закрыт, поэтому список открыт тому же кругу, что работает с банком (как `listRequestArticles`).
 */
export async function listBankArticles(ctx: Ctx): Promise<Result<{ expense: BankArticleOption[]; income: BankArticleOption[] }>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  const scope = bankScopeIds(ctx.actor);
  const ownIncome = scope ? (scope.length ? or(isNull(incomeArticles.legalEntityId), inArray(incomeArticles.legalEntityId, [...scope])) : isNull(incomeArticles.legalEntityId)) : undefined;
  const [expense, income] = await Promise.all([
    getDb().select({ id: expenseArticles.id, name: expenseArticles.name, systemCode: expenseArticles.systemCode }).from(expenseArticles)
      .where(eq(expenseArticles.isActive, true)).orderBy(asc(expenseArticles.name)),
    getDb().select({ id: incomeArticles.id, name: incomeArticles.name, systemCode: incomeArticles.systemCode }).from(incomeArticles)
      .where(and(eq(incomeArticles.isActive, true), ownIncome)).orderBy(asc(incomeArticles.name)),
  ]);
  return ok({ expense, income });
}
