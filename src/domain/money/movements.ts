// Запись движений денег (M.3.3): единственное место, где пишется `money_movements`. Остаток места = SUM(amount_delta).
// Порядок блокировок: документ-источник FOR UPDATE (вызывающий) → места по возрастанию id, `pg_advisory_xact_lock(7002, …)`.
import { and, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { moneyMovements, moneyPlaces } from '@/db/schema';
import { fail } from '@/domain/ledger/failure';
import type { Tx } from '@/domain/platform';
import type { Id, SysCtx } from '@/domain/platform/types';
import { weekStartOf } from '@/domain/bank/recon/week';
import { assertClosedEditPermit } from './closedEdit';
import { FREE_NEGATIVE_PLACES, MONEY_FLOW_RULE, NO_NEGATIVE_PLACES } from './flow';
import { assertPeriodOpen } from './periods';
import type { MoneyFlow, MoneyLine, MoneyPlaceKind, MoneySource } from './types';
import { checkExpenseDuplicate } from './incomeExpense';

export const MONEY_LOCK_NAMESPACE = 7002;
/** Блокировка источника движений: повтор и гонка двух вызовов по одному (источник, ревизия) идут по очереди. */
export const MONEY_SOURCE_LOCK_NAMESPACE = 7003;
/** Источники без документа-владельца под FOR UPDATE: их запись идемпотентна по (источник, ревизия). */
const IDEMPOTENT_SOURCES: readonly MoneySource['kind'][] = ['shift', 'bank_line', 'payout'];

export type PostMovementsArgs = {
  source: MoneySource; revision: number; lines: MoneyLine[];
  /** Момент движения; по умолчанию `sys.now`. */
  at?: Date;
  /** Подтверждённое предупреждение о перерасходе места (`money.overdraft`). */
  allowOverdraft?: boolean;
  /** Разрешение учредителя на правку закрытого периода (id предложения `closed_period_edit`). */
  closedEditId?: Id;
};

async function lockPlaces(tx: Tx, placeIds: Id[]): Promise<void> {
  for (const placeId of [...new Set(placeIds)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(${MONEY_LOCK_NAMESPACE}, hashtext(${placeId}))`);
  }
}

export async function lockSource(tx: Tx, source: MoneySource): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${MONEY_SOURCE_LOCK_NAMESPACE}, hashtext(${`${source.kind}:${source.id}`}))`);
}

async function placeKinds(tx: Tx, placeIds: Id[]): Promise<Map<Id, MoneyPlaceKind>> {
  if (placeIds.length === 0) return new Map();
  const rows = await tx.select({ id: moneyPlaces.id, kind: moneyPlaces.kind }).from(moneyPlaces).where(inArray(moneyPlaces.id, [...new Set(placeIds)]));
  return new Map(rows.map((r) => [r.id, r.kind]));
}

/** Остатки мест на сейчас (после блокировки). */
async function balancesOf(tx: Tx, placeIds: Id[]): Promise<Map<Id, number>> {
  if (placeIds.length === 0) return new Map();
  const rows = await tx.select({ placeId: moneyMovements.placeId, sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` })
    .from(moneyMovements).where(inArray(moneyMovements.placeId, placeIds)).groupBy(moneyMovements.placeId);
  return new Map(rows.map((r) => [r.placeId as Id, Number(r.sum)]));
}

/** Строки одного вида одного вызова: знак, место, статья; перемещения дают в сумме ноль. */
function validateLines(lines: MoneyLine[], kinds: Map<Id, MoneyPlaceKind>): void {
  if (lines.length === 0) fail('VALIDATION', 'money.err.noLines');
  const sums = new Map<MoneyFlow, number>();
  for (const line of lines) {
    const rule = MONEY_FLOW_RULE[line.flow];
    if (!rule) fail('VALIDATION', 'money.err.flowUnknown', { flow: line.flow });
    if (!Number.isSafeInteger(line.amountDelta) || line.amountDelta === 0) fail('VALIDATION', 'money.err.amountInvalid', { flow: line.flow });
    if (rule.sign !== 0 && Math.sign(line.amountDelta) !== rule.sign) fail('VALIDATION', 'money.err.flowSign', { flow: line.flow });
    if (rule.places.length === 0 ? line.placeId !== null : line.placeId === null) fail('VALIDATION', 'money.err.flowPlace', { flow: line.flow });
    if (line.placeId) {
      const kind = kinds.get(line.placeId);
      if (!kind) fail('NOT_FOUND', 'money.err.placeNotFound', { placeId: line.placeId });
      if (!rule.places.includes(kind)) fail('VALIDATION', 'money.err.flowPlace', { flow: line.flow, placeKind: kind });
    }
    if (rule.needsArticle && !line.articleId) fail('VALIDATION', 'money.err.articleRequired', { flow: line.flow });
    sums.set(line.flow, (sums.get(line.flow) ?? 0) + line.amountDelta);
  }
  for (const [flow, sum] of sums) {
    if (MONEY_FLOW_RULE[flow].balanced && sum !== 0) fail('VALIDATION', 'money.err.transferUnbalanced', { flow, sum });
  }
}

/**
 * Закрытый день точки и закрытая неделя банка не принимают строк с бизнес-днём; исключение — разрешение учредителя на ровно эту правку.
 * Неделя банка проверяется здесь, в общем пути записи: касса, отчёт дня, выдачи и всё остальное закрываются разом, а не каждая команда по отдельности.
 */
async function checkPeriods(tx: Tx, lines: MoneyLine[], source: MoneySource, closedEditId?: Id): Promise<void> {
  const weeks = new Set<string>();
  for (const line of lines) {
    if (line.flow === 'opening') continue;
    if (line.businessDate) weeks.add(weekStartOf(line.businessDate));
    if (!line.locationId) continue;
    if (!line.businessDate) fail('VALIDATION', 'money.err.businessDateRequired', { flow: line.flow });
    if (closedEditId) await assertClosedEditPermit(tx, closedEditId, { scopeKey: line.locationId, periodKey: line.businessDate }, source);
    else await assertPeriodOpen(tx, 'day', line.locationId, line.businessDate);
  }
  if (closedEditId) return;
  for (const weekStart of weeks) await assertPeriodOpen(tx, 'bank_week', 'all', weekStart);
}

function checkOverdraft(lines: MoneyLine[], kinds: Map<Id, MoneyPlaceKind>, before: Map<Id, number>, allowOverdraft: boolean): void {
  const net = new Map<Id, number>();
  for (const line of lines) if (line.placeId) net.set(line.placeId, (net.get(line.placeId) ?? 0) + line.amountDelta);
  const negative = [...net].filter(([id, delta]) => delta < 0 && (before.get(id) ?? 0) + delta < 0)
    .map(([placeId, delta]) => ({ placeId, kind: kinds.get(placeId) as MoneyPlaceKind, balance: before.get(placeId) ?? 0, after: (before.get(placeId) ?? 0) + delta }));
  const forbidden = negative.filter((n) => NO_NEGATIVE_PLACES.includes(n.kind));
  if (forbidden.length > 0) fail('VALIDATION', 'money.err.cashNegative', { overdraft: forbidden });
  const warn = negative.filter((n) => !FREE_NEGATIVE_PLACES.includes(n.kind));
  if (warn.length > 0 && !allowOverdraft) fail('VALIDATION', 'money.overdraft', { overdraft: warn });
}

/**
 * Пишет движения источника. Проверяет знак и места вида (`MONEY_FLOW_RULE`), что перемещение даёт ноль, закрытый период и
 * перерасход: главная касса и касса менеджера в минус — запрет, остальное — предупреждение `money.overdraft`.
 */
export async function postMoneyMovements(tx: Tx, sys: SysCtx, args: PostMovementsArgs): Promise<void> {
  const placeIds = args.lines.flatMap((l) => (l.placeId ? [l.placeId] : []));
  const kinds = await placeKinds(tx, placeIds);
  validateLines(args.lines, kinds);
  if (IDEMPOTENT_SOURCES.includes(args.source.kind)) {
    await lockSource(tx, args.source);
    const [written] = await tx.select({ one: sql`1` }).from(moneyMovements).where(and(eq(moneyMovements.sourceKind, args.source.kind),
      eq(moneyMovements.sourceId, args.source.id), eq(moneyMovements.revision, args.revision), isNull(moneyMovements.reversesId))).limit(1);
    if (written) return;
  }
  await lockPlaces(tx, placeIds);
  await checkPeriods(tx, args.lines, args.source, args.closedEditId);
  checkOverdraft(args.lines, kinds, await balancesOf(tx, [...new Set(placeIds)]), args.allowOverdraft ?? false);
  const at = args.at ?? sys.now;
  const inserted = await tx.insert(moneyMovements).values(args.lines.map((l) => ({
    sourceKind: args.source.kind, sourceId: args.source.id, revision: args.revision, placeId: l.placeId, amountDelta: l.amountDelta, flow: l.flow,
    articleId: l.articleId ?? null, locationId: l.locationId ?? null, legalEntityId: l.legalEntityId ?? null, employeeId: l.employeeId ?? null,
    payrollMonth: l.payrollMonth ?? null, supplierId: l.supplierId ?? null, businessDate: l.businessDate ?? null,
    closedEditId: args.closedEditId ?? null, at,
  }))).returning({ id: moneyMovements.id, flow: moneyMovements.flow });
  await checkExpenseDuplicate(tx, sys, { movementIds: inserted.filter((r) => r.flow === 'expense').map((r) => r.id) });
}

/**
 * Обратные строки ревизии источника: те же место, вид и разрешающие поля с обратным знаком (ОПиУ и ДДС сворачиваются в ноль).
 * Уже обращённые строки пропускаются — повтор безопасен. Возвращает число записанных строк.
 */
export async function reverseMoneyMovements(tx: Tx, sys: SysCtx, args: { source: MoneySource; revision: number; closedEditId?: Id }): Promise<number> {
  await lockSource(tx, args.source);
  const reversal = tx.select({ one: sql`1` }).from(sql`money_movements mv_r`).where(sql`mv_r.reverses_id = ${moneyMovements.id}`);
  const originals = await tx.select().from(moneyMovements).where(and(
    eq(moneyMovements.sourceKind, args.source.kind), eq(moneyMovements.sourceId, args.source.id), eq(moneyMovements.revision, args.revision),
    isNull(moneyMovements.reversesId), notExists(reversal)));
  if (originals.length === 0) return 0;
  const placeIds = originals.flatMap((o) => (o.placeId ? [o.placeId] : []));
  await lockPlaces(tx, placeIds);
  const lines: MoneyLine[] = originals.map((o) => ({ placeId: o.placeId, amountDelta: -o.amountDelta, flow: o.flow, locationId: o.locationId,
    businessDate: o.businessDate }));
  await checkPeriods(tx, lines, args.source, args.closedEditId);
  await tx.insert(moneyMovements).values(originals.map((o) => ({
    sourceKind: o.sourceKind, sourceId: o.sourceId, revision: o.revision, placeId: o.placeId, amountDelta: -o.amountDelta, flow: o.flow,
    articleId: o.articleId, locationId: o.locationId, legalEntityId: o.legalEntityId, employeeId: o.employeeId, payrollMonth: o.payrollMonth,
    supplierId: o.supplierId, businessDate: o.businessDate, reversesId: o.id, closedEditId: args.closedEditId ?? null, at: sys.now,
  })));
  return originals.length;
}
