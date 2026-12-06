// Строки смены: схема входа, проверка против справочников точки и сборка денежных движений (источник `shift`, M.3.3).
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { cardTerminals, cashRegisters, deliveryAggregators, employees, expenseArticles, files, incomeArticles, shiftLines, shiftPinConfirmations, suppliers } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { ownFiles } from '@/domain/files';
import { commissionOf, commissionPctAt, ensurePlace, type MoneyLine } from '@/domain/money';
import { employeesAssignedAt, expectedSalary, monthAdvanceTotal } from '@/domain/payroll';
import { err, ok, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { CASH_MOVE_DIRECTION, CASH_MOVE_KINDS, type ShiftLineInput } from './types';

const MAX_KOPECKS = 100_000_000_000;
const uuid = z.uuid('errors.field.invalid');
const kopecks = z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(MAX_KOPECKS, 'errors.field.invalid');
const positive = kopecks.min(1, 'errors.field.invalid');
const text = (max: number) => z.string().trim().min(1, 'errors.field.required').max(max, 'errors.field.invalid');
const counter = z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(2_000_000_000, 'errors.field.invalid');

export const lineSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('revenue_cash'), registerId: uuid.nullish(), amount: kopecks, zNumber: counter.nullish(), checks: counter.nullish(),
    cumulativeTotal: kopecks.nullish(), photoFileId: uuid.nullish() }),
  z.object({ kind: z.literal('revenue_card'), terminalId: uuid, amount: kopecks }),
  z.object({ kind: z.literal('revenue_delivery'), aggregatorId: uuid, amount: kopecks }),
  z.object({ kind: z.literal('refund'), method: z.enum(['cash', 'card']), terminalId: uuid.nullish(), amount: positive, reason: text(300) }),
  z.object({ kind: z.literal('discount'), amount: positive, reason: text(300) }),
  z.object({ kind: z.literal('expense'), articleId: uuid, payee: text(200), amount: positive, paidBy: z.enum(['cash', 'debt']),
    supplierId: uuid.nullish(), photoFileId: uuid.nullish() }),
  z.object({ kind: z.literal('advance'), employeeId: uuid, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.field.invalid'), amount: positive,
    acknowledged: z.boolean().optional() }),
  z.object({ kind: z.literal('cash_move'), moveKind: z.enum(CASH_MOVE_KINDS), amount: positive, comment: z.string().trim().max(300).nullish(), incomeArticleId: uuid.nullish() }),
]);
export const linesSchema = z.array(lineSchema).max(200);

export type PreparedLine = {
  input: ShiftLineInput;
  commission: Money;
  legalEntityId: Id | null;
  pinConfirmed: boolean;
  overLimitAck: boolean;
  /** Аванс выше порога, но «согласован»: из него растёт тревога `payroll_advance_over_limit`. */
  overLimit: { limit: Money; total: Money; expected: Money } | null;
};

const invalid = (field: string, key: string) => err('VALIDATION', 'errors.validation', { fields: { [field]: key } });
const unique = <T>(values: (T | null | undefined)[]): T[] => [...new Set(values.filter((v): v is T => v != null))];

/**
 * Проверяет строки против справочников точки: ККТ, терминалы и агрегаторы — свои и действующие, Z с фото у каждой ККТ, фото чека от порога,
 * долг — с поставщиком, аванс — своему сотруднику (50% ожидаемой — предупреждение, если не «согласовано»). Комиссия — по ставке на дату.
 */
export async function prepareLines(tx: Tx, ctx: Ctx, args: { shiftId: Id; locationId: Id; hasCashRegister: boolean; businessDate: LocalDate; lines: ShiftLineInput[]; requireZ: boolean }):
  Promise<Result<PreparedLine[]>> {
  const { lines, locationId } = args;
  const settings = await getSettings();
  const registers = await tx.select().from(cashRegisters).where(and(eq(cashRegisters.locationId, locationId), eq(cashRegisters.isActive, true)));
  const terminals = await tx.select().from(cardTerminals).where(and(eq(cardTerminals.locationId, locationId), eq(cardTerminals.isActive, true)));
  const registerById = new Map(registers.map((r) => [r.id, r]));
  const terminalById = new Map(terminals.map((t) => [t.id, t]));
  const cashLines = lines.filter((l): l is Extract<ShiftLineInput, { kind: 'revenue_cash' }> => l.kind === 'revenue_cash');
  const useRegisters = args.hasCashRegister && registers.length > 0;
  if (useRegisters && args.requireZ) {
    for (const r of registers) {
      const line = cashLines.find((l) => l.registerId === r.id);
      if (!line) return invalid('lines', 'cash.err.registerMissing');
      if (!line.photoFileId) return invalid('lines', 'cash.err.zPhotoRequired');
    }
  }
  if (new Set(cashLines.map((l) => l.registerId ?? '-')).size !== cashLines.length) return invalid('lines', 'cash.err.duplicateRegister');
  const photoProblem = await checkPhotoFiles(tx, ctx, args.shiftId, lines);
  if (photoProblem) return photoProblem;
  const aggIds = unique(lines.map((l) => (l.kind === 'revenue_delivery' ? l.aggregatorId : null)));
  const knownAggregators = aggIds.length ? new Set((await tx.select({ id: deliveryAggregators.id }).from(deliveryAggregators).where(and(inArray(deliveryAggregators.id, aggIds), eq(deliveryAggregators.isActive, true)))).map((a) => a.id)) : new Set<Id>();
  const supplierIds = unique(lines.map((l) => (l.kind === 'expense' ? l.supplierId : null)));
  const articleIds = unique(lines.map((l) => (l.kind === 'expense' ? l.articleId : null)));
  const knownSuppliers = supplierIds.length ? new Set((await tx.select({ id: suppliers.id }).from(suppliers).where(inArray(suppliers.id, supplierIds))).map((s) => s.id)) : new Set<Id>();
  const knownArticles = new Map((articleIds.length ? await tx.select({ id: expenseArticles.id, receiptPhotoMin: expenseArticles.receiptPhotoMin }).from(expenseArticles)
    .where(and(inArray(expenseArticles.id, articleIds), eq(expenseArticles.isActive, true))) : []).map((a) => [a.id, a.receiptPhotoMin] as const));
  const incomeArticleById = await loadIncomeArticles(tx, lines);
  const advances = await checkAdvances(tx, args, lines, settings.thresholds.payrollAdvanceWarnPct);
  if (!advances.ok) return advances;
  const prepared: PreparedLine[] = [];
  for (const [index, line] of lines.entries()) {
    const base: PreparedLine = { input: line, commission: 0, legalEntityId: null, pinConfirmed: false, overLimitAck: false, overLimit: null };
    switch (line.kind) {
      case 'revenue_cash': {
        if (useRegisters) {
          const register = line.registerId ? registerById.get(line.registerId) : undefined;
          if (!register) return invalid('lines', 'cash.err.registerUnknown');
          base.legalEntityId = register.legalEntityId;
        }
        break;
      }
      case 'revenue_card': case 'refund': {
        const terminalId = line.terminalId;
        if (line.kind === 'refund' && line.method === 'cash') break;
        const terminal = terminalId ? terminalById.get(terminalId) : undefined;
        if (!terminal) return invalid('lines', 'cash.err.terminalUnknown');
        base.legalEntityId = terminal.legalEntityId;
        if (line.kind === 'revenue_card') base.commission = commissionOf(line.amount, (await commissionPctAt(tx, { terminalId: terminal.id }, args.businessDate)) ?? 0);
        break;
      }
      case 'revenue_delivery': {
        if (!knownAggregators.has(line.aggregatorId)) return invalid('lines', 'cash.err.aggregatorUnknown');
        base.commission = commissionOf(line.amount, (await commissionPctAt(tx, { aggregatorId: line.aggregatorId }, args.businessDate)) ?? 0);
        break;
      }
      case 'expense': {
        if (!knownArticles.has(line.articleId)) return invalid('lines', 'cash.err.articleUnknown');
        if (line.paidBy === 'debt' && (!line.supplierId || !knownSuppliers.has(line.supplierId))) return invalid('lines', 'cash.err.supplierRequired');
        if (line.amount >= (knownArticles.get(line.articleId) ?? settings.thresholds.receiptPhotoMin) && !line.photoFileId) return invalid('lines', 'cash.err.receiptPhotoRequired');
        break;
      }
      case 'cash_move': {
        const problem = checkIncomeArticle(line, incomeArticleById, locationId);
        if (problem) return problem;
        break;
      }
      case 'advance': {
        const checked = advances.data.get(index);
        base.pinConfirmed = checked?.pinConfirmed ?? false;
        base.overLimitAck = line.kind === 'advance' && line.acknowledged === true;
        base.overLimit = checked?.over ?? null;
        break;
      }
      default:
        break;
    }
    prepared.push(base);
  }
  return ok(prepared);
}

type AdvanceCheck = { pinConfirmed: boolean; over: { limit: Money; total: Money; expected: Money } | null };
type AdvanceCache = { employee: typeof employees.$inferSelect | undefined; assigned: Set<Id>; given: number };

/**
 * Проверка авансов смены отдельным проходом: сотрудник действующий и работает на точке в месяце аванса; порог (доля ожидаемой зарплаты) —
 * накопительный: уже выданное по движениям плюс авансы этой смены по тому же сотруднику и месяцу. Выше порога без «согласовано» — отказ,
 * с «согласовано» — строка идёт дальше с пометкой `over` (тревога). Ключ результата — номер строки.
 */
export async function checkAdvances(tx: Tx, args: { shiftId: Id; locationId: Id }, lines: readonly ShiftLineInput[], warnPct: number): Promise<Result<Map<number, AdvanceCheck>>> {
  const cache = new Map<string, AdvanceCache>();
  const out = new Map<number, AdvanceCheck>();
  for (const [index, line] of lines.entries()) {
    if (line.kind !== 'advance') continue;
    let entry = cache.get(`${line.employeeId}:${line.month}`);
    if (!entry) {
      const [employee] = await tx.select().from(employees).where(eq(employees.id, line.employeeId));
      const assigned = new Set((await employeesAssignedAt(tx, args.locationId, line.month)).map((e) => e.id));
      entry = { employee, assigned, given: await monthAdvanceTotal(tx, line.employeeId, line.month) };
      cache.set(`${line.employeeId}:${line.month}`, entry);
    }
    if (!entry.employee || entry.employee.status !== 'active') return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    if (!entry.assigned.has(line.employeeId)) return err('FORBIDDEN', 'payroll.err.employeeNotAssigned');
    entry.given += line.amount;
    const expected = await expectedSalary(tx, { employeeId: line.employeeId, month: line.month });
    const limit = expected === null ? null : Math.floor((expected * warnPct) / 100);
    const isOver = limit !== null && expected !== null && entry.given > limit;
    if (isOver && line.acknowledged !== true) {
      return err('VALIDATION', 'cash.advance.overLimit', { meta: { employeeId: line.employeeId, month: line.month, limit, total: entry.given, expected } });
    }
    const [confirmed] = await tx.select({ id: shiftPinConfirmations.id }).from(shiftPinConfirmations)
      .where(and(eq(shiftPinConfirmations.shiftId, args.shiftId), eq(shiftPinConfirmations.employeeId, line.employeeId))).limit(1);
    out.set(index, { pinConfirmed: Boolean(confirmed), over: isOver ? { limit: limit as Money, total: entry.given, expected: expected as Money } : null });
  }
  return ok(out);
}

/**
 * Файлы Z и чеков смены (фото или PDF, R48). Z — только с назначением `z_report`, чек расхода — `receipt`: сверка Z (M-23) различает их по
 * назначению. Новый файл, которого смена ещё не держит, — только своя загрузка (`files.ownFiles`): файл смены открывают все, кому открыт
 * отчёт дня (`canSeeShiftFile`), и чужой файл по id (чек закупки с ценами) иначе стал бы им виден. Файлы прежних ревизий этой смены правка
 * оставляет без проверки автора: круг читателей у них тот же.
 */
async function checkPhotoFiles(tx: Tx, ctx: Ctx, shiftId: Id, lines: readonly ShiftLineInput[]): Promise<Result<never> | null> {
  const expected = new Map<Id, 'z_report' | 'receipt'>();
  for (const l of lines) {
    if (l.kind === 'revenue_cash' && l.photoFileId) expected.set(l.photoFileId, 'z_report');
    if (l.kind === 'expense' && l.photoFileId) expected.set(l.photoFileId, 'receipt');
  }
  if (expected.size === 0) return null;
  const ids = [...expected.keys()];
  const rows = await tx.select({ id: files.id, purpose: files.purpose }).from(files).where(inArray(files.id, ids));
  for (const [id, purpose] of expected) {
    const row = rows.find((r) => r.id === id);
    if (!row) return invalid('lines', 'cash.err.photoUnknown');
    if (row.purpose !== purpose) return invalid('lines', purpose === 'z_report' ? 'cash.err.zPhotoPurpose' : 'cash.err.receiptPhotoPurpose');
  }
  // фото Z лежит и в строке `revenue_cash`, поэтому строк смены (любой ревизии) достаточно
  const held = new Set((await tx.selectDistinct({ id: shiftLines.photoFileId }).from(shiftLines)
    .where(and(eq(shiftLines.shiftId, shiftId), inArray(shiftLines.photoFileId, ids)))).map((r) => r.id));
  const fresh = ids.filter((id) => !held.has(id));
  if ((await ownFiles(tx, ctx, fresh)) === null) return invalid('lines', 'cash.err.photoUnknown');
  return null;
}

/**
 * Движения смены (источник `shift`, ревизия смены): наличные в кассу точки, карта и доставка «в пути» с комиссией, возвраты, расходы
 * «из кассы», авансы (`salary_advance`, не расход), движения кассы. Расход «в долг» денег не двигает: долг и расход признаёт таск долгов.
 * `gap` — разница «принято − сдано прошлой сменой» (`correction`), `closingDiff` — излишек или недостача по пересчёту закрытия.
 */
export async function buildMovements(tx: Tx, args: { now: Date; locationId: Id; businessDate: LocalDate; prepared: PreparedLine[]; gap: Money; closingDiff: Money }): Promise<MoneyLine[]> {
  const { locationId, businessDate } = args;
  const till = await ensurePlace(tx, { kind: 'point_till', locationId }, args.now);
  const base = { locationId, businessDate };
  const lines: MoneyLine[] = [];
  const push = (line: MoneyLine) => { if (line.amountDelta !== 0) lines.push({ ...base, ...line }); };
  if (args.gap !== 0) push({ placeId: till, amountDelta: args.gap, flow: 'correction' });
  for (const p of args.prepared) {
    const l = p.input;
    const withEntity = { legalEntityId: p.legalEntityId };
    switch (l.kind) {
      case 'revenue_cash': push({ placeId: till, amountDelta: l.amount, flow: 'revenue_cash', ...withEntity }); break;
      case 'revenue_card': {
        const place = await ensurePlace(tx, { kind: 'transit_terminal', refId: l.terminalId }, args.now);
        push({ placeId: place, amountDelta: l.amount, flow: 'revenue_card', ...withEntity });
        push({ placeId: place, amountDelta: -p.commission, flow: 'commission', ...withEntity });
        break;
      }
      case 'revenue_delivery': {
        const place = await ensurePlace(tx, { kind: 'transit_aggregator', refId: l.aggregatorId }, args.now);
        push({ placeId: place, amountDelta: l.amount, flow: 'revenue_delivery' });
        push({ placeId: place, amountDelta: -p.commission, flow: 'commission' });
        break;
      }
      case 'refund': {
        const place = l.method === 'cash' ? till : await ensurePlace(tx, { kind: 'transit_terminal', refId: l.terminalId as Id }, args.now);
        push({ placeId: place, amountDelta: -l.amount, flow: 'refund', ...withEntity });
        break;
      }
      case 'expense':
        if (l.paidBy === 'cash') push({ placeId: till, amountDelta: -l.amount, flow: 'expense', articleId: l.articleId, supplierId: l.supplierId ?? null });
        break;
      case 'advance': push({ placeId: till, amountDelta: -l.amount, flow: 'salary_advance', employeeId: l.employeeId, payrollMonth: l.month }); break;
      case 'cash_move': lines.push(...(await moveLines(tx, args.now, till, l, base))); break;
      default: break;
    }
  }
  if (args.closingDiff > 0) push({ placeId: till, amountDelta: args.closingDiff, flow: 'cash_surplus' });
  if (args.closingDiff < 0) push({ placeId: till, amountDelta: args.closingDiff, flow: 'shortage_pending' });
  return lines;
}

async function moveLines(tx: Tx, now: Date, till: Id, line: Extract<ShiftLineInput, { kind: 'cash_move' }>, base: { locationId: Id; businessDate: LocalDate }): Promise<MoneyLine[]> {
  const direction = CASH_MOVE_DIRECTION[line.moveKind];
  const amount = line.amount;
  if (line.moveKind === 'to_founder') return [{ ...base, placeId: till, amountDelta: -amount, flow: 'founder_payout' }];
  if (line.moveKind === 'from_founder') return [{ ...base, placeId: till, amountDelta: amount, flow: 'founder_deposit' }];
  if (line.moveKind === 'other_income') return [{ ...base, placeId: till, amountDelta: amount, flow: 'other_income', articleId: line.incomeArticleId ?? null }];
  // инкассация, подотчёт и размен — перемещение между кассой точки и «в пути» этой точки: в расходы не попадает
  const transit = await ensurePlace(tx, { kind: 'transit_encashment', locationId: base.locationId }, now);
  const sign = direction === 'out' ? -1 : 1;
  return [{ ...base, placeId: till, amountDelta: sign * amount, flow: 'transfer' }, { ...base, placeId: transit, amountDelta: -sign * amount, flow: 'transfer' }];
}


type IncomeArticleRow = { isRent: boolean; isActive: boolean; systemCode: string | null; locationId: Id | null };

/** Статьи прочего дохода, названные в движениях «прочий доход» (M-16). */
async function loadIncomeArticles(tx: Tx, lines: ShiftLineInput[]): Promise<Map<Id, IncomeArticleRow>> {
  const ids = unique(lines.map((l) => (l.kind === 'cash_move' && l.moveKind === 'other_income' ? l.incomeArticleId : null)));
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ id: incomeArticles.id, isRent: incomeArticles.isRent, isActive: incomeArticles.isActive, systemCode: incomeArticles.systemCode, locationId: incomeArticles.locationId }).from(incomeArticles).where(inArray(incomeArticles.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Прочий доход наличными идёт по статье дохода; «Аренда (доход)» в кассе заблокирована — аренду принимает только банк (M-16, M-34).
 * Остальные движения кассы статьи не несут.
 */
function checkIncomeArticle(line: Extract<ShiftLineInput, { kind: 'cash_move' }>, articles: Map<Id, IncomeArticleRow>, shiftLocationId: Id): Result<never> | null {
  if (line.moveKind !== 'other_income') return line.incomeArticleId ? invalid('lines', 'cash.err.incomeArticleNotAllowed') : null;
  if (!line.incomeArticleId) return invalid('lines', 'cash.err.incomeArticleRequired');
  const article = articles.get(line.incomeArticleId);
  if (!article || !article.isActive) return invalid('lines', 'cash.err.incomeArticleUnknown');
  if (article.isRent) return invalid('lines', 'cash.err.rentNotInCash');
  // системные статьи («Излишки кассы» и др.) ведёт сам модуль, а статья другой точки гасила бы чужую тревогу «прочий доход не пришёл»
  if (article.systemCode !== null || (article.locationId !== null && article.locationId !== shiftLocationId)) return invalid('lines', 'cash.err.incomeArticleNotAllowed');
  return null;
}
