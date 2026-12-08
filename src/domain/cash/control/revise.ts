// Правка сданного отчёта (M-21): новая ревизия смены с причиной, прежние суммы — в событии `revised`, деньги — обратными и новыми движениями.
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { dailyReportEvents, dailyReports, shiftLines, shifts, zReports } from '@/db/schema';
import { syncShiftExpensesOnCredit } from '@/domain/payables';
import { catchFailure } from '@/domain/ledger/failure';
import { assertClosedEditPermit, assertPeriodOpen, postMoneyMovements, reverseMoneyMovements } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { lineRow } from '../close';
import { closingDiff, expectedClosing } from '../formula';
import { buildMovements, linesSchema, prepareLines } from '../lines';
import { dayTotalLines, type DayTotalAmounts } from '../dayTotalLines';
import { canWork, loadPoint, lockShift } from '../shared';
import type { ShiftLineInput } from '../types';
import { scanZGaps } from './zgaps';

const uuid = z.uuid('errors.field.invalid');
const reviseSchema = z.object({
  idempotencyKey: uuid, shiftId: uuid, reason: z.string().trim().min(3, 'cashctl.err.reasonShort').max(500), lines: linesSchema,
  diffComment: z.string().trim().max(500).nullish(),
  /** Разрешение учредителя на правку закрытого отчёта (`requestReportEdit` → `decideClosedEdit`). */
  closedEditId: uuid.nullish(),
});

export type ReviseResult = { shiftId: Id; revision: number; expected: Money; diff: Money };

type LineRow = typeof shiftLines.$inferSelect;

/** Строки итога дня: наличные без ККТ и карта. */
const isTotalLine = (l: ShiftLineInput): boolean => (l.kind === 'revenue_cash' && !l.registerId) || l.kind === 'revenue_card';
type ZRow = typeof zReports.$inferSelect;

/** Строки действующей ревизии (как их отдаёт карточка отчёта) обратно в форму смены: из них собирается правка, суммы меняются, остальное — как было. */
export function linesAsInput(lines: LineRow[], zs: ZRow[]): ShiftLineInput[] {
  return lines.map((l): ShiftLineInput => {
    switch (l.kind) {
      case 'revenue_cash': {
        const z = zs.find((x) => x.cashRegisterId === l.cashRegisterId);
        return { kind: 'revenue_cash', registerId: l.cashRegisterId, amount: l.amount, zNumber: z?.zNumber ?? null, checks: z?.checksCount ?? null, cumulativeTotal: z?.cumulativeTotal ?? null, photoFileId: l.photoFileId };
      }
      case 'revenue_card': return { kind: 'revenue_card', terminalId: l.terminalId as Id, amount: l.amount };
      case 'revenue_delivery': return { kind: 'revenue_delivery', aggregatorId: l.aggregatorId as Id, amount: l.amount };
      case 'refund': return { kind: 'refund', method: l.refundMethod ?? 'cash', terminalId: l.terminalId, amount: l.amount, reason: l.reason ?? '' };
      case 'discount': return { kind: 'discount', amount: l.amount, reason: l.reason ?? '' };
      case 'expense': return { kind: 'expense', articleId: l.articleId as Id, payee: l.payee ?? '', amount: l.amount, paidBy: l.paidBy ?? 'cash', supplierId: l.supplierId, photoFileId: l.photoFileId };
      case 'advance': return { kind: 'advance', employeeId: l.employeeId as Id, month: l.payrollMonth ?? '', amount: l.amount, acknowledged: l.overLimitAck };
      case 'cash_move': return { kind: 'cash_move', moveKind: l.moveKind as Extract<ShiftLineInput, { kind: 'cash_move' }>['moveKind'], amount: l.amount, comment: l.reason, incomeArticleId: l.incomeArticleId };
    }
  });
}

/** То же из базы: строки и Z действующей ревизии смены. */
export async function currentLinesAsInput(tx: Tx, shiftId: Id, revision: number): Promise<ShiftLineInput[]> {
  const lines = await tx.select().from(shiftLines).where(and(eq(shiftLines.shiftId, shiftId), eq(shiftLines.revision, revision))).orderBy(shiftLines.createdAt);
  const zs = await tx.select().from(zReports).where(and(eq(zReports.shiftId, shiftId), eq(zReports.revision, revision)));
  return linesAsInput(lines, zs);
}

/**
 * Правит сданную смену: ревизия +1, строки и Z новой ревизии, обратные движения прежней и новые. «Проверен» снимается (отчёт снова `submitted`).
 * Закрытый отчёт — только с `closedEditId` и остаётся закрытым (M.3.4): одно разрешение — одна ревизия, следующая правка — по новому разрешению.
 * Правка не должна менять недостачу смены: её решение уже принято или ждёт — для этого есть корректировка.
 */
export async function reviseReport(ctx: Ctx, input: z.input<typeof reviseSchema>): Promise<Result<ReviseResult>> {
  const parsed = reviseSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { lines, ...s } = parsed.data;
  return catchFailure(() => withTx((tx) => reviseShiftTx(tx, ctx, s, { lines: lines as ShiftLineInput[] })));
}

type ReviseArgs = Omit<z.output<typeof reviseSchema>, 'lines'>;
/** Строки правки: готовые строки формы или две суммы итога дня — последние только у смены `day_total`. */
export type ReviseSource = { lines: ShiftLineInput[] } | { dayTotal: DayTotalAmounts };

/** Повтор ключа правки: того же автора — итог записанной правки с `replayed`, чужого — CONFLICT, чужой точки — FORBIDDEN. Нет правки с ключом — `null`. */
async function replayOf(tx: Tx, ctx: Ctx, key: Id): Promise<Result<ReviseResult> | null> {
  const [again] = await tx.select().from(dailyReportEvents).where(eq(dailyReportEvents.idempotencyKey, key));
  if (!again) return null;
  const [prev] = await tx.select({ locationId: dailyReports.locationId }).from(dailyReports).where(eq(dailyReports.id, again.reportId));
  if (!prev || !canWork(ctx, prev.locationId)) return err('FORBIDDEN');
  if (again.actorUserId !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  const [shift] = await tx.select().from(shifts).where(eq(shifts.id, again.shiftId as Id));
  return { ok: true as const, replayed: true, data: { shiftId: shift.id, revision: again.revision ?? shift.currentRevision, expected: shift.expectedClosing ?? 0, diff: shift.diff ?? 0 } };
}

/** Разрешение учредителя уже потрачено правкой этого отчёта: его id лежит в событии `revised`. */
async function permitSpent(tx: Tx, reportId: Id, closedEditId: Id): Promise<boolean> {
  const [used] = await tx.select({ id: dailyReportEvents.id }).from(dailyReportEvents)
    .where(and(eq(dailyReportEvents.reportId, reportId), eq(dailyReportEvents.kind, 'revised'), sql`${dailyReportEvents.data}->>'closedEditId' = ${closedEditId}`)).limit(1);
  return Boolean(used);
}

/** Тело правки внутри транзакции команды: `reviseReport` (строки формы) и `cash.reviseDayTotal` (две суммы итога). */
export async function reviseShiftTx(tx: Tx, ctx: Ctx, s: ReviseArgs, from: ReviseSource): Promise<Result<ReviseResult>> {
  const shift = await lockShift(tx, s.shiftId);
  // повтор ищется под блокировкой смены: второе нажатие ждёт первую правку и получает её итог, а не вторую запись с тем же ключом
  const again = await replayOf(tx, ctx, s.idempotencyKey);
  if (again) return again;
  if (!shift) return err('NOT_FOUND');
  const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, shift.reportId)).for('update');
  if (!canWork(ctx, report.locationId)) return err('FORBIDDEN');
  // итог дня (R17) правится без пересчётов: только две суммы
  const isTotal = shift.entryMode === 'day_total';
  // две суммы заменили бы все строки полной смены: правка итога — только у смены `day_total`
  if ('dayTotal' in from && !isTotal) return err('CONFLICT', 'cash.dayTotal.err.notDayTotal');
  if (shift.status !== 'submitted' || (!isTotal && (shift.closingCount === null || shift.openedCount === null))) return err('CONFLICT', 'cashctl.err.notRevisable');
  const built = 'dayTotal' in from ? await dayTotalLines(tx, report.locationId, from.dayTotal) : ok(from.lines);
  if (!built.ok) return built;
  const lines = built.data;
  if (isTotal && !lines.every(isTotalLine)) return err('VALIDATION', 'errors.validation', { fields: { lines: 'cash.dayTotal.err.onlyTotals' } });
  if (report.status === 'closed' && !s.closedEditId) return err('CONFLICT', 'cashctl.err.closedNeedsPermit');
  // разрешение учредителя проверяется явно: у смены без движений движения его не проверят
  if (report.status === 'closed' && s.closedEditId) await assertClosedEditPermit(tx, s.closedEditId, { scopeKey: report.locationId, periodKey: report.businessDate }, { kind: 'shift', id: shift.id });
  // одно разрешение — одна ревизия: ядро денег пускает тот же источник повторно (ревизия = обратные + новые движения), прежнюю правку помнит событие отчёта
  if (report.status === 'closed' && s.closedEditId && (await permitSpent(tx, report.id, s.closedEditId))) return err('CONFLICT', 'money.err.closedEditUsed');
  if (report.status !== 'closed') await assertPeriodOpen(tx, 'day', report.locationId, report.businessDate);
  const point = await loadPoint(tx, report.locationId);
  if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
  const counts = isTotal ? null : { opened: shift.openedCount as Money, closing: shift.closingCount as Money };
  const current = await currentLinesAsInput(tx, shift.id, shift.currentRevision);
  // снятия менеджера кассы, с которыми смена сдана (M.3.5): правка меняет строки, а не пересчёты и не снятия — их сумма берётся из сданного итога
  const pickedUp = counts && shift.expectedClosing !== null ? expectedClosing(counts.opened, current) - shift.expectedClosing : 0;
  const expected = counts ? expectedClosing(counts.opened, lines, pickedUp) : null;
  const diff = counts && expected !== null ? closingDiff(counts.closing, expected) : null;
  const oldDiff = shift.diff ?? 0;
  if ((diff ?? 0) !== oldDiff && ((diff ?? 0) < 0 || oldDiff < 0)) return err('VALIDATION', 'errors.validation', { fields: { lines: 'cashctl.err.changesShortage' } });
  if (diff !== null && diff < 0 && !s.diffComment?.trim() && !shift.diffComment) return err('VALIDATION', 'errors.validation', { fields: { diffComment: 'cash.err.diffCommentRequired' } });
  const prepared = await prepareLines(tx, ctx, { shiftId: shift.id, locationId: report.locationId, hasCashRegister: isTotal ? false : point.hasCashRegister, businessDate: report.businessDate, lines, requireZ: !isTotal });
  if (!prepared.ok) return prepared;
  const before = { revision: shift.currentRevision, expected: shift.expectedClosing, diff: shift.diff, diffComment: shift.diffComment, lines: current };
  const revision = shift.currentRevision + 1;
  await tx.update(shifts).set({ currentRevision: revision, expectedClosing: expected, diff, diffComment: s.diffComment?.trim() || shift.diffComment }).where(eq(shifts.id, shift.id));
  const inserted = prepared.data.length === 0 ? [] : await tx.insert(shiftLines).values(prepared.data.map((p) => lineRow(shift.id, revision, p, ctx.now))).returning({ id: shiftLines.id });
  const zRows = prepared.data.flatMap((p) => (p.input.kind === 'revenue_cash' && p.input.registerId && p.input.photoFileId ? [{ shiftId: shift.id, revision, cashRegisterId: p.input.registerId,
    zNumber: p.input.zNumber ?? null, checksCount: p.input.checks ?? null, cumulativeTotal: p.input.cumulativeTotal ?? null, photoFileId: p.input.photoFileId, createdAt: ctx.now }] : []));
  if (zRows.length > 0) await tx.insert(zReports).values(zRows);
  await syncShiftExpensesOnCredit(tx, ctx, { shiftId: shift.id, revision, locationId: report.locationId, lines: prepared.data.map((p, i) => ({ id: inserted[i].id, ...p.input, legalEntityId: p.legalEntityId })) });
  const source = { kind: 'shift' as const, id: shift.id };
  const permit = s.closedEditId ?? undefined;
  await reverseMoneyMovements(tx, ctx, { source, revision: shift.currentRevision, closedEditId: permit });
  const movements = await buildMovements(tx, { now: ctx.now, locationId: report.locationId, businessDate: report.businessDate, prepared: prepared.data,
    gap: counts ? counts.opened - (shift.handedOver ?? counts.opened) : 0, closingDiff: diff ?? 0 });
  if (movements.length > 0) await postMoneyMovements(tx, ctx, { source, revision, lines: movements, allowOverdraft: true, closedEditId: permit });
  await tx.insert(dailyReportEvents).values({ reportId: report.id, shiftId: shift.id, kind: 'revised', revision, reason: s.reason, data: { before, closedEditId: permit ?? null },
    actorUserId: ctx.actor.userId, idempotencyKey: s.idempotencyKey, at: ctx.now });
  // закрытый отчёт остаётся закрытым: день закрыт, и вторая правка идёт тем же путём — просьба и новое разрешение
  if (report.status !== 'submitted' && report.status !== 'closed') await tx.update(dailyReports).set({ status: 'submitted', checkedAt: null, checkedBy: null }).where(eq(dailyReports.id, report.id));
  await scanZGaps(tx, ctx, shift.id);
  return ok({ shiftId: shift.id, revision, expected: expected ?? 0, diff: diff ?? 0 });
}
