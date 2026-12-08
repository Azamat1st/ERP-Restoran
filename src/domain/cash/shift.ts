// Открытие смены слепым пересчётом (M-10), черновик, подтверждение аванса PIN (M-15), нерабочая смена (M-20).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { dailyReports, employees, shiftDrafts, shiftPinConfirmations, shifts } from '@/db/schema';
import { raise } from '@/domain/alerts';
import { verifyWorkerPin } from '@/domain/identity';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { assertPeriodOpen } from '@/domain/money';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { businessTodayOf, canWork, loadPoint, lockShift, refreshReportStatus, requiredKinds, reportKey, tillBalance } from './shared';
import { NOT_WORKED_REASONS, SHIFT_KINDS, type ShiftKind } from './types';

const uuid = z.uuid('errors.field.invalid');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');
const MAX_DRAFT_CHARS = 200_000;

const openSchema = z.object({
  idempotencyKey: uuid, locationId: uuid, kind: z.enum(SHIFT_KINDS), businessDate: date.optional(),
  openedCount: z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid'),
});

export type OpenShiftResult = { shiftId: Id; reportId: Id; handedOver: Money; diff: Money };

/**
 * Открывает смену: управляющий вслепую считает кассу и вводит «принято», и только после записи система отдаёт «сдано прошлой
 * сменой» (книга кассы точки). Разница ≠ 0 — тревога `shift_gap` (любая, ТЗ:356). Повтор ключа — та же смена, `replayed`.
 */
export async function openShift(ctx: Ctx, input: z.input<typeof openSchema>): Promise<Result<OpenShiftResult>> {
  const parsed = openSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (!canWork(ctx, s.locationId)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    /** Повтор ключа: та же смена `replayed`; ключ чужого автора — CONFLICT; ключа нет — `null`. */
    const replay = async () => {
      const [again] = await tx.select().from(shifts).where(eq(shifts.idempotencyKey, s.idempotencyKey));
      if (!again) return null;
      if (again.openedBy !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, data: { shiftId: again.id, reportId: again.reportId, handedOver: again.handedOver ?? 0, diff: (again.openedCount ?? 0) - (again.handedOver ?? 0) }, replayed: true };
    };
    const again = await replay();
    if (again) return again;
    const point = await loadPoint(tx, s.locationId);
    if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
    // итог дня и полная смена не сдают один день двумя путями (в том числе офлайн-очередью /api/shifts)
    if (point.entryMode === 'day_total') return err('CONFLICT', 'cash.dayTotal.err.dayTotalMode');
    if (!requiredKinds(point.shiftMode).includes(s.kind)) return err('VALIDATION', 'errors.validation', { fields: { kind: 'cash.err.shiftKind' } });
    const businessDate = s.businessDate ?? (await businessTodayOf(ctx.now));
    if (businessDate > (await businessTodayOf(ctx.now))) return err('VALIDATION', 'errors.validation', { fields: { businessDate: 'cash.err.futureDate' } });
    await assertPeriodOpen(tx, 'day', s.locationId, businessDate);
    await tx.insert(dailyReports).values({ locationId: s.locationId, businessDate, createdAt: ctx.now }).onConflictDoNothing();
    const [report] = await tx.select().from(dailyReports).where(reportKey(s.locationId, businessDate)).for('update');
    if (report.status === 'checked' || report.status === 'closed') return err('CONFLICT', 'cash.err.reportLocked');
    const [existing] = await tx.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.reportId, report.id), eq(shifts.kind, s.kind)));
    // второй одинаковый запрос ждал отчёт дня, пока первый открывал смену: ему — та же смена повтором, а не «смена уже есть»
    if (existing) return (await replay()) ?? err('CONFLICT', 'cash.err.shiftExists');
    if (report.status === 'submitted') await tx.update(dailyReports).set({ status: 'draft', submittedAt: null }).where(eq(dailyReports.id, report.id));
    const handedOver = await tillBalance(tx, s.locationId, ctx.now);
    const [row] = await tx.insert(shifts).values({ reportId: report.id, kind: s.kind, status: 'open', openedCount: s.openedCount, handedOver,
      openedBy: ctx.actor.userId, openedAt: ctx.now, idempotencyKey: s.idempotencyKey, createdAt: ctx.now }).returning({ id: shifts.id });
    const diff = s.openedCount - handedOver;
    if (diff !== 0) {
      await raise(tx, { type: 'shift_gap', dedupeKey: `shift_gap:${row.id}`, at: ctx.now, locationId: s.locationId,
        data: { location: point.name, date: businessDate, kind: s.kind, expected: handedOver, counted: s.openedCount, diff } });
    }
    return ok({ shiftId: row.id, reportId: report.id, handedOver, diff });
  }));
}

const draftSchema = z.object({ shiftId: uuid, payload: z.record(z.string(), z.unknown()) });

/** Черновик открытой смены на сервере (кроме черновика на телефоне): что внесено, но не сдано. */
export async function saveShiftDraft(ctx: Ctx, input: z.input<typeof draftSchema>): Promise<Result<{ savedAt: string }>> {
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (JSON.stringify(parsed.data.payload).length > MAX_DRAFT_CHARS) return err('VALIDATION', 'errors.validation', { fields: { payload: 'errors.field.invalid' } });
  return catchFailure(() => withTx(async (tx) => {
    const shift = await lockShift(tx, parsed.data.shiftId);
    if (!shift) return err('NOT_FOUND');
    const [report] = await tx.select({ locationId: dailyReports.locationId }).from(dailyReports).where(eq(dailyReports.id, shift.reportId));
    if (!canWork(ctx, report.locationId)) return err('FORBIDDEN');
    if (shift.status !== 'open') return err('CONFLICT', 'cash.err.shiftNotOpen');
    await tx.insert(shiftDrafts).values({ shiftId: shift.id, payload: parsed.data.payload, updatedAt: ctx.now })
      .onConflictDoUpdate({ target: shiftDrafts.shiftId, set: { payload: parsed.data.payload, updatedAt: ctx.now } });
    return ok({ savedAt: ctx.now.toISOString() });
  }));
}

const pinSchema = z.object({ shiftId: uuid, employeeId: uuid, pin: z.string().min(4).max(8) });

/**
 * Работник подтверждает аванс своим PIN на телефоне управляющего (M-15). Неверный PIN возвращается Result (попытка считается в лимит,
 * откат её не сотрёт). У сотрудника нет доступа с PIN — аванс остаётся «без PIN», подпись на бумаге.
 */
export async function confirmAdvancePin(ctx: Ctx, input: z.input<typeof pinSchema>): Promise<Result<{ employeeId: Id }>> {
  const parsed = pinSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const shift = await lockShift(tx, s.shiftId);
    if (!shift) return err('NOT_FOUND');
    const [report] = await tx.select({ locationId: dailyReports.locationId }).from(dailyReports).where(eq(dailyReports.id, shift.reportId));
    if (!canWork(ctx, report.locationId)) return err('FORBIDDEN');
    if (shift.status !== 'open') return err('CONFLICT', 'cash.err.shiftNotOpen');
    const [employee] = await tx.select({ id: employees.id, workerId: employees.workerId }).from(employees).where(eq(employees.id, s.employeeId));
    if (!employee) return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    if (!employee.workerId) return err('VALIDATION', 'cash.err.noPin');
    const verified = await verifyWorkerPin(tx, ctx, { workerId: employee.workerId, pin: s.pin, locationId: report.locationId });
    if (!verified.ok) return verified;
    await tx.insert(shiftPinConfirmations).values({ shiftId: shift.id, employeeId: employee.id, workerId: employee.workerId, at: ctx.now });
    return ok({ employeeId: employee.id });
  }));
}

const notWorkedSchema = z.object({ idempotencyKey: uuid, locationId: uuid, kind: z.enum(SHIFT_KINDS), businessDate: date, reason: z.enum(NOT_WORKED_REASONS) });

/** Нерабочая смена сдаётся нулями с причиной из списка (M-20); день собирается из смен. */
export async function markShiftNotWorked(ctx: Ctx, input: z.input<typeof notWorkedSchema>): Promise<Result<{ shiftId: Id; reportStatus: 'draft' | 'submitted' }>> {
  const parsed = notWorkedSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (!canWork(ctx, s.locationId)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [replay] = await tx.select().from(shifts).where(eq(shifts.idempotencyKey, s.idempotencyKey));
    if (replay) {
      if (replay.openedBy !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      const [rep] = await tx.select({ status: dailyReports.status }).from(dailyReports).where(eq(dailyReports.id, replay.reportId));
      return { ok: true as const, data: { shiftId: replay.id, reportStatus: rep.status === 'draft' ? ('draft' as const) : ('submitted' as const) }, replayed: true };
    }
    const point = await loadPoint(tx, s.locationId);
    if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
    if (!requiredKinds(point.shiftMode).includes(s.kind)) return err('VALIDATION', 'errors.validation', { fields: { kind: 'cash.err.shiftKind' } });
    if (s.businessDate > (await businessTodayOf(ctx.now))) return err('VALIDATION', 'errors.validation', { fields: { businessDate: 'cash.err.futureDate' } });
    await assertPeriodOpen(tx, 'day', s.locationId, s.businessDate as LocalDate);
    await tx.insert(dailyReports).values({ locationId: s.locationId, businessDate: s.businessDate, createdAt: ctx.now }).onConflictDoNothing();
    const [report] = await tx.select().from(dailyReports).where(reportKey(s.locationId, s.businessDate)).for('update');
    if (report.status === 'checked' || report.status === 'closed') return err('CONFLICT', 'cash.err.reportLocked');
    const [existing] = await tx.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.reportId, report.id), eq(shifts.kind, s.kind as ShiftKind)));
    if (existing) return err('CONFLICT', 'cash.err.shiftExists');
    if (report.status === 'submitted') await tx.update(dailyReports).set({ status: 'draft', submittedAt: null }).where(eq(dailyReports.id, report.id));
    const [row] = await tx.insert(shifts).values({ reportId: report.id, kind: s.kind, status: 'not_worked', notWorkedReason: s.reason, entryMode: point.entryMode, openedBy: ctx.actor.userId,
      openedAt: ctx.now, submittedAt: ctx.now, submittedBy: ctx.actor.userId, idempotencyKey: s.idempotencyKey, createdAt: ctx.now }).returning({ id: shifts.id });
    const reportStatus = await refreshReportStatus(tx, { reportId: report.id, mode: point.shiftMode, now: ctx.now });
    return ok({ shiftId: row.id, reportStatus });
  }));
}
