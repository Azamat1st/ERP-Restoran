// Закрытие смены: слепой пересчёт вдвоём (M-17) и сдача (M-11, M-12, M-13, M-14, M-16, M-18). Деньги пишутся один раз, при сдаче.
import { syncShiftExpensesOnCredit } from '@/domain/payables';
import { raiseAdvanceOverLimit } from '@/domain/payroll';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cashShortages, dailyReports, shiftDrafts, shiftLines, shifts, zReports } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { verifyWorkerPin } from '@/domain/identity';
import { catchFailure } from '@/domain/ledger/failure';
import { assertPeriodOpen, postMoneyMovements, requireApproval } from '@/domain/money';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { closingDiff, expectedClosing } from './formula';
import { overdueKey } from './control/overdue';
import { scanZGaps } from './control/zgaps';
import { buildMovements, linesSchema, prepareLines, type PreparedLine } from './lines';
import { canWork, loadPoint, lockShift, pickedUpInShift, refreshReportStatus } from './shared';
import { postShortageWriteOff } from './shortage';
import type { ShiftLineInput } from './types';

const uuid = z.uuid('errors.field.invalid');
const kopecks = z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
const countSchema = z.object({
  shiftId: uuid, closingCount: kopecks, lines: linesSchema,
  /** Второй пересчитывает вместе и подтверждает PIN (работник точки). */
  signer: z.object({ workerId: uuid, pin: z.string().min(4).max(8) }),
  /** Пересчёт сделан без сети и дошёл из очереди телефона: время телефона (снятие кассы после него в смену не входит). */
  clientCountedAt: z.iso.datetime({ offset: true }).nullish(),
});

export type CloseCountResult = { closingCount: Money; expected: Money; diff: Money };

/**
 * Пишет пересчёт закрытия (один раз) и только потом отдаёт ожидаемый остаток и разницу — порядок слепого пересчёта. Второй подтверждает PIN;
 * неверный PIN возвращается Result (попытка считается в лимит). Другая сумма после записи — CONFLICT; та же — повтор без изменений.
 */
export async function countShiftClose(ctx: Ctx, input: z.input<typeof countSchema>): Promise<Result<CloseCountResult>> {
  const parsed = countSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const shift = await lockShift(tx, s.shiftId);
    if (!shift) return err('NOT_FOUND');
    const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, shift.reportId));
    if (!canWork(ctx, report.locationId)) return err('FORBIDDEN');
    if (shift.status !== 'open' || shift.openedCount === null) return err('CONFLICT', 'cash.err.shiftNotOpen');
    const pickedUp = await pickedUpInShift(tx, report.locationId, shift, ctx.now, s.clientCountedAt ? new Date(s.clientCountedAt) : null);
    const expected = expectedClosing(shift.openedCount, s.lines as ShiftLineInput[], pickedUp);
    const draft = { lines: s.lines };
    await tx.insert(shiftDrafts).values({ shiftId: shift.id, payload: draft, updatedAt: ctx.now })
      .onConflictDoUpdate({ target: shiftDrafts.shiftId, set: { payload: draft, updatedAt: ctx.now } });
    if (shift.closingCount !== null) {
      if (shift.closingCount !== s.closingCount) return err('CONFLICT', 'cash.err.countLocked');
      return ok({ closingCount: shift.closingCount, expected, diff: closingDiff(shift.closingCount, expected) });
    }
    const verified = await verifyWorkerPin(tx, ctx, { workerId: s.signer.workerId, pin: s.signer.pin, locationId: report.locationId });
    if (!verified.ok) return verified;
    const diff = closingDiff(s.closingCount, expected);
    await tx.update(shifts).set({ closingCount: s.closingCount, closingCountedAt: ctx.now, secondSignerWorkerId: s.signer.workerId, expectedClosing: expected, diff })
      .where(eq(shifts.id, shift.id));
    return ok({ closingCount: s.closingCount, expected, diff });
  }));
}

const submitSchema = z.object({
  shiftId: uuid, submitKey: uuid, lines: linesSchema, diffComment: z.string().trim().max(500).nullish(),
  /** Время по телефону: сдано без сети — отчёт честно несёт момент сдачи (ТЗ:90). */
  clientSubmittedAt: z.iso.datetime({ offset: true }).nullish(),
  /** Пересчёт закрытия этой сдачи сделан без сети (то же, что у `countShiftClose`). */
  clientCountedAt: z.iso.datetime({ offset: true }).nullish(),
});

export type SubmitShiftResult = { shiftId: Id; expected: Money; diff: Money; reportStatus: 'draft' | 'submitted'; shortageId: Id | null };

/**
 * Сдаёт смену: строки, Z-отчёты, движения денег (источник `shift`), излишек или недостача, тревоги `cash_refund` и `cash_discrepancy`.
 * Нужны пересчёт закрытия и второй. Без фото Z смену не сдать. Повтор того же `submitKey` — тот же итог, `replayed`.
 */
export async function submitShift(ctx: Ctx, input: z.input<typeof submitSchema>): Promise<Result<SubmitShiftResult>> {
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  const lines = s.lines as ShiftLineInput[];
  return catchFailure(() => withTx(async (tx) => {
    const shift = await lockShift(tx, s.shiftId);
    if (!shift) return err('NOT_FOUND');
    const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, shift.reportId));
    if (!canWork(ctx, report.locationId)) return err('FORBIDDEN');
    if (shift.status !== 'open') {
      if (shift.status === 'submitted' && shift.submitKey === s.submitKey) {
        const [shortage] = await tx.select({ id: cashShortages.id }).from(cashShortages).where(eq(cashShortages.shiftId, shift.id));
        return { ok: true as const, replayed: true, data: { shiftId: shift.id, expected: shift.expectedClosing ?? 0, diff: shift.diff ?? 0,
          reportStatus: report.status === 'draft' ? ('draft' as const) : ('submitted' as const), shortageId: shortage?.id ?? null } };
      }
      return err('CONFLICT', 'cash.err.shiftNotOpen');
    }
    const point = await loadPoint(tx, report.locationId);
    if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
    if (shift.closingCount === null || shift.openedCount === null) return err('VALIDATION', 'errors.validation', { fields: { closingCount: 'cash.err.countRequired' } });
    if (!shift.secondSignerWorkerId && !shift.secondSignerUserId) return err('VALIDATION', 'errors.validation', { fields: { signer: 'cash.err.signerRequired' } });
    await assertPeriodOpen(tx, 'day', report.locationId, report.businessDate);
    const pickedUp = await pickedUpInShift(tx, report.locationId, shift, ctx.now, s.clientCountedAt ? new Date(s.clientCountedAt) : null);
    const expected = expectedClosing(shift.openedCount, lines, pickedUp);
    const diff = closingDiff(shift.closingCount, expected);
    const prepared = await prepareLines(tx, ctx, { shiftId: shift.id, locationId: report.locationId, hasCashRegister: point.hasCashRegister, businessDate: report.businessDate, lines, requireZ: true });
    if (!prepared.ok) return prepared;
    if (diff < 0 && !s.diffComment?.trim()) return err('VALIDATION', 'errors.validation', { fields: { diffComment: 'cash.err.diffCommentRequired' } });
    // строки изменились после пересчёта: ожидаемая у пересчёта записана, разница теперь считается по новым строкам — это метим, не молчим
    const changedAfterCount = shift.expectedClosing !== null && shift.expectedClosing !== expected;
    const revision = shift.currentRevision;
    const inserted = prepared.data.length === 0 ? [] : await tx.insert(shiftLines).values(prepared.data.map((p) => lineRow(shift.id, revision, p, ctx.now))).returning({ id: shiftLines.id });
    const zRows = prepared.data.flatMap((p) => (p.input.kind === 'revenue_cash' && p.input.registerId && p.input.photoFileId ? [{ shiftId: shift.id, revision, cashRegisterId: p.input.registerId,
      zNumber: p.input.zNumber ?? null, checksCount: p.input.checks ?? null, cumulativeTotal: p.input.cumulativeTotal ?? null, photoFileId: p.input.photoFileId, createdAt: ctx.now }] : []));
    if (zRows.length > 0) await tx.insert(zReports).values(zRows);
    await syncShiftExpensesOnCredit(tx, ctx, { shiftId: shift.id, revision, locationId: report.locationId, lines: prepared.data.map((p, i) => ({ id: inserted[i].id, ...p.input, legalEntityId: p.legalEntityId })) });
    const movements = await buildMovements(tx, { now: ctx.now, locationId: report.locationId, businessDate: report.businessDate, prepared: prepared.data,
      gap: shift.openedCount - (shift.handedOver ?? shift.openedCount), closingDiff: diff });
    if (movements.length > 0) await postMoneyMovements(tx, ctx, { source: { kind: 'shift', id: shift.id }, revision, lines: movements, allowOverdraft: true });
    const settings = await getSettings();
    for (const [index, p] of prepared.data.entries()) {
      if (p.input.kind === 'refund' && p.input.method === 'cash') {
        await raise(tx, { type: 'cash_refund', dedupeKey: `cash_refund:${inserted[index].id}`, at: ctx.now, locationId: report.locationId,
          data: { location: point.name, date: report.businessDate, amount: p.input.amount, reason: p.input.reason } });
      }
    }
    for (const p of prepared.data) {
      if (p.input.kind === 'advance' && p.overLimit && p.overLimitAck) await raiseAdvanceOverLimitFromShift(tx, ctx, { input: p.input, over: p.overLimit, locationId: report.locationId,
        location: point.name, date: report.businessDate });
    }
    if (changedAfterCount) {
      await raise(tx, { type: 'shift_gap', dedupeKey: `shift_gap:${shift.id}:lines`, at: ctx.now, locationId: report.locationId,
        data: { location: point.name, date: report.businessDate, kind: shift.kind, expected, counted: shift.closingCount, diff, linesChangedAfterCount: true } });
    }
    const shortageId = diff < 0 ? await recordShortage(tx, ctx, { changedAfterCount, shiftId: shift.id, amount: -diff, comment: s.diffComment ?? null, threshold: settings.thresholds.cashDiscrepancyCommentMax,
      locationId: report.locationId, businessDate: report.businessDate, location: point.name, kind: shift.kind }) : null;
    await tx.update(shifts).set({ status: 'submitted', expectedClosing: expected, diff, diffComment: s.diffComment?.trim() || null, submittedAt: ctx.now, submittedBy: ctx.actor.userId,
      submitKey: s.submitKey, clientSubmittedAt: s.clientSubmittedAt ? new Date(s.clientSubmittedAt) : null }).where(eq(shifts.id, shift.id));
    await tx.delete(shiftDrafts).where(eq(shiftDrafts.shiftId, shift.id));
    const reportStatus = await refreshReportStatus(tx, { reportId: report.id, mode: point.shiftMode, now: ctx.now });
    if (reportStatus === 'submitted') await autoClose(tx, { dedupeKey: overdueKey(report.locationId, report.businessDate), reasonKey: 'cashctl.alert.submitted', at: ctx.now });
    await scanZGaps(tx, ctx, shift.id);
    return ok({ shiftId: shift.id, expected, diff, reportStatus, shortageId });
  }));
}

export function lineRow(shiftId: Id, revision: number, p: PreparedLine, now: Date) {
  const l = p.input;
  const base = { shiftId, revision, kind: l.kind, amount: l.amount, commission: p.commission, pinConfirmed: p.pinConfirmed, overLimitAck: p.overLimitAck, createdAt: now };
  switch (l.kind) {
    case 'revenue_cash': return { ...base, cashRegisterId: l.registerId ?? null, photoFileId: l.photoFileId ?? null };
    case 'revenue_card': return { ...base, terminalId: l.terminalId };
    case 'revenue_delivery': return { ...base, aggregatorId: l.aggregatorId };
    case 'refund': return { ...base, refundMethod: l.method, terminalId: l.terminalId ?? null, reason: l.reason };
    case 'discount': return { ...base, reason: l.reason };
    case 'expense': return { ...base, articleId: l.articleId, payee: l.payee, paidBy: l.paidBy, supplierId: l.supplierId ?? null, photoFileId: l.photoFileId ?? null };
    case 'advance': return { ...base, employeeId: l.employeeId, payrollMonth: l.month };
    case 'cash_move': return { ...base, moveKind: l.moveKind, reason: l.comment ?? null, incomeArticleId: l.incomeArticleId ?? null };
  }
}

/** Недостача до порога (200 ₽) — комментарий и сразу «Недостача кассы»; выше — решение одного шага, тревога `cash_discrepancy`. */
async function recordShortage(tx: Parameters<typeof refreshReportStatus>[0], ctx: Ctx, a: { changedAfterCount: boolean; shiftId: Id; amount: Money; comment: string | null; threshold: Money;
  locationId: Id; businessDate: string; location: string; kind: string }): Promise<Id> {
  const small = a.amount <= a.threshold;
  const [row] = await tx.insert(cashShortages).values({ shiftId: a.shiftId, amount: a.amount, status: small ? 'write_off' : 'pending', comment: a.comment,
    decidedAt: small ? ctx.now : null, createdAt: ctx.now }).returning({ id: cashShortages.id });
  if (small) {
    await postShortageWriteOff(tx, ctx, { shortageId: row.id, amount: a.amount, locationId: a.locationId, businessDate: a.businessDate });
    return row.id;
  }
  await requireApproval(tx, ctx, { subject: 'cash_shortage', subjectId: row.id, amount: a.amount, founderMin: Number.MAX_SAFE_INTEGER, steps: ['check'] });
  await raise(tx, { type: 'cash_discrepancy', dedupeKey: `cash_discrepancy:${a.shiftId}`, at: ctx.now, locationId: a.locationId,
    data: { shiftId: a.shiftId, location: a.location, date: a.businessDate, kind: a.kind, amount: a.amount, comment: a.comment ?? '', linesChangedAfterCount: a.changedAfterCount } });
  return row.id;
}

/** Аванс выше порога, но «согласован»: тревога управляющему и гл. бухгалтеру (M-74) — одна открытая на сотрудника и месяц (ключ в `payroll`). */
async function raiseAdvanceOverLimitFromShift(tx: Parameters<typeof refreshReportStatus>[0], ctx: Ctx, a: { input: Extract<ShiftLineInput, { kind: 'advance' }>;
  over: { limit: Money; total: Money; expected: Money }; locationId: Id; location: string; date: string }): Promise<void> {
  await raiseAdvanceOverLimit(tx, ctx, { employeeId: a.input.employeeId, month: a.input.month, locationId: a.locationId, location: a.location, date: a.date, amount: a.input.amount, over: a.over });
}
