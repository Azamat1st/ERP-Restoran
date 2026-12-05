// Табель команды (M-73): смены, часы, штуки по дням. Действует последняя запись дня. Месяц точки закрывают до 3-го; после закрытия
// правит только гл. бухгалтер с причиной (записи помечены `closed_edit` и видны списком учредителям). Закрытие и проверка периода —
// `closePeriod` / `assertPeriodOpen` ядра денег (вид `timesheet_month`, область — id точки или «office»).
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { employees, timesheetEntries } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { assertPeriodOpen, closePeriod, findClosedPeriod } from '@/domain/money/periods';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Result } from '@/domain/platform/types';
import { assignmentAt, assignmentsOf, businessToday, isMonth, monthEnd, monthOf, monthStart } from './shared';
import { OFFICE_SCOPE_KEY, type TimesheetDayState } from './types';

const uuid = z.uuid('errors.field.invalid');
const MAX_ENTRIES = 300;
const MAX_SHIFTS = 4;
const MAX_HOURS = 24;
const MAX_PIECES = 100_000;

export const scopeKeyOf = (locationId: Id | null): string => locationId ?? OFFICE_SCOPE_KEY;

const entrySchema = z.object({
  employeeId: uuid,
  shifts: z.number().int('errors.field.invalid').min(0).max(MAX_SHIFTS),
  hours: z.number().min(0).max(MAX_HOURS),
  pieces: z.number().int('errors.field.invalid').min(0).max(MAX_PIECES).default(0),
});
const recordSchema = z.object({
  idempotencyKey: uuid, locationId: uuid.nullable(), workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid'),
  reason: z.string().trim().max(300).nullish(), entries: z.array(entrySchema).min(1).max(MAX_ENTRIES),
});
export type TimesheetEntryInput = z.input<typeof entrySchema>;

/** Права на табель: точка — по `payroll.timesheet.work` со своей точкой; «Офис» (без точки) — гл. бухгалтер и учредитель. */
const canWork = (ctx: Ctx, locationId: Id | null) => can(ctx.actor, 'payroll.timesheet.work', { locationId: locationId ?? undefined });

/** Записывает день: по сотруднику одна запись, последняя действует. Закрытый месяц — только гл. бухгалтер и только с причиной. */
export async function recordTimesheet(ctx: Ctx, input: z.input<typeof recordSchema>): Promise<Result<{ saved: number; closedEdit: boolean }>> {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (!canWork(ctx, s.locationId)) return err('FORBIDDEN');
  if (new Set(s.entries.map((e) => e.employeeId)).size !== s.entries.length) return err('VALIDATION', 'errors.validation', { fields: { entries: 'payroll.err.duplicateEmployee' } });
  return catchFailure(() => withTx(async (tx) => {
    const [replay] = await tx.select({ author: timesheetEntries.authorUserId, closedEdit: timesheetEntries.closedEdit }).from(timesheetEntries)
      .where(eq(timesheetEntries.idempotencyKey, s.idempotencyKey)).limit(1);
    if (replay) {
      if (replay.author !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, data: { saved: s.entries.length, closedEdit: replay.closedEdit }, replayed: true };
    }
    if (s.workDate > (await businessToday(ctx.now))) return err('VALIDATION', 'errors.validation', { fields: { workDate: 'payroll.err.futureDate' } });
    const closedId = await findClosedPeriod(tx, 'timesheet_month', scopeKeyOf(s.locationId), monthOf(s.workDate));
    let closedEdit = false;
    if (closedId) {
      if (!can(ctx.actor, 'payroll.timesheet.edit_closed')) await assertPeriodOpen(tx, 'timesheet_month', scopeKeyOf(s.locationId), monthOf(s.workDate));
      if (!s.reason?.trim()) return err('VALIDATION', 'errors.validation', { fields: { reason: 'payroll.err.reasonRequired' } });
      closedEdit = true;
    }
    const ids = s.entries.map((e) => e.employeeId);
    const found = await tx.select({ id: employees.id }).from(employees).where(and(inArray(employees.id, ids), eq(employees.status, 'active')));
    if (found.length !== ids.length) return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    // Только свои люди: каждый сотрудник назначен на эту точку (или «Офис») на месяц дня — иначе управляющий писал бы часы чужим.
    const assigned = new Set((await employeesAssignedAt(tx, s.locationId, monthOf(s.workDate))).map((e) => e.id));
    if (ids.some((id) => !assigned.has(id))) return err('FORBIDDEN', 'payroll.err.employeeNotAssigned');
    await tx.insert(timesheetEntries).values(s.entries.map((e) => ({ employeeId: e.employeeId, locationId: s.locationId, workDate: s.workDate, shifts: e.shifts,
      hours: e.hours, pieces: e.pieces, reason: s.reason?.trim() || null, closedEdit, authorUserId: ctx.actor.userId, idempotencyKey: s.idempotencyKey, createdAt: ctx.now })));
    return ok({ saved: s.entries.length, closedEdit });
  }));
}

const closeSchema = z.object({ locationId: uuid.nullable(), month: z.string().refine(isMonth, 'errors.field.invalid') });

/** Закрытие табеля месяца точки (месяц должен закончиться). Повтор — тот же результат. Закрывает тревогу «табель не закрыт». */
export async function closeTimesheet(ctx: Ctx, input: z.input<typeof closeSchema>): Promise<Result<{ closedId: Id }>> {
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  const allowed = can(ctx.actor, 'payroll.timesheet.close', { locationId: s.locationId ?? undefined }) || (s.locationId === null && canWork(ctx, null));
  if (!allowed) return err('FORBIDDEN');
  return catchFailure<{ closedId: Id }>(() => withTx(async (tx) => {
    if (monthEnd(s.month) >= (await businessToday(ctx.now))) return err('VALIDATION', 'errors.validation', { fields: { month: 'payroll.err.monthNotEnded' } });
    const closed = await closePeriod(tx, ctx, { kind: 'timesheet_month', scopeKey: scopeKeyOf(s.locationId), periodKey: s.month });
    if (!closed.replayed) {
      await autoClose(tx, { dedupeKey: `timesheet_not_closed:${scopeKeyOf(s.locationId)}:${s.month}`, reasonKey: 'payroll.alert.closed', at: ctx.now });
    }
    return { ok: true as const, data: { closedId: closed.id }, replayed: closed.replayed };
  }));
}

/** Активные сотрудники, у которых на месяц назначение на эту точку (null — «Офис»). */
export async function employeesAssignedAt(tx: Tx, locationId: Id | null, month: string): Promise<{ id: Id; fullName: string; position: string }[]> {
  const emps = await tx.select({ id: employees.id, fullName: employees.fullName, position: employees.position }).from(employees).where(eq(employees.status, 'active')).orderBy(employees.fullName);
  const assigns = await assignmentsOf(tx, emps.map((e) => e.id));
  return emps.filter((e) => {
    const a = assignmentAt(assigns.get(e.id) ?? [], month);
    return a !== null && a.locationId === locationId;
  });
}

/** Для кассы (таск 08, «Что осталось заполнить»): заполнен ли табель точки за день. Сотрудников нет — `not_required`. */
export async function timesheetDayStatus(tx: Tx, args: { locationId: Id | null; date: LocalDate }): Promise<TimesheetDayState> {
  const month = monthOf(args.date);
  const assigned = await employeesAssignedAt(tx, args.locationId, month);
  const monthClosed = (await findClosedPeriod(tx, 'timesheet_month', scopeKeyOf(args.locationId), month)) !== null;
  if (assigned.length === 0) return { status: 'not_required', total: 0, marked: 0, monthClosed };
  const rows = await tx.selectDistinct({ employeeId: timesheetEntries.employeeId }).from(timesheetEntries)
    .where(and(args.locationId ? eq(timesheetEntries.locationId, args.locationId) : undefined, eq(timesheetEntries.workDate, args.date),
      inArray(timesheetEntries.employeeId, assigned.map((e) => e.id))));
  const marked = rows.length;
  return { status: marked === 0 ? 'empty' : marked < assigned.length ? 'partial' : 'filled', total: assigned.length, marked, monthClosed };
}

export type TimesheetDay = { employeeId: Id; fullName: string; position: string; shifts: number | null; hours: number | null; pieces: number | null };
export type TimesheetScreen = { locationId: Id | null; date: LocalDate; monthClosed: boolean; days: TimesheetDay[]; state: TimesheetDayState };

/** Табель дня точки для экрана: сотрудники точки и их последние записи. Управляющий — только своя точка. */
export async function getTimesheetDay(ctx: Ctx, input: { locationId: Id | null; date: LocalDate }): Promise<Result<TimesheetScreen>> {
  if (!canWork(ctx, input.locationId)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const assigned = await employeesAssignedAt(tx, input.locationId, monthOf(input.date));
    const entries = assigned.length === 0 ? [] : await tx.select().from(timesheetEntries)
      .where(and(args(input.locationId), eq(timesheetEntries.workDate, input.date), inArray(timesheetEntries.employeeId, assigned.map((e) => e.id))))
      .orderBy(timesheetEntries.id);
    const last = new Map(entries.map((e) => [e.employeeId, e]));
    return ok({ locationId: input.locationId, date: input.date, monthClosed: (await findClosedPeriod(tx, 'timesheet_month', scopeKeyOf(input.locationId), monthOf(input.date))) !== null,
      days: assigned.map((e) => ({ employeeId: e.id, fullName: e.fullName, position: e.position, shifts: last.get(e.id)?.shifts ?? null,
        hours: last.get(e.id)?.hours ?? null, pieces: last.get(e.id)?.pieces ?? null })),
      state: await timesheetDayStatus(tx, { locationId: input.locationId, date: input.date }) });
  });
}
const args = (locationId: Id | null) => (locationId ? eq(timesheetEntries.locationId, locationId) : undefined);

export type MonthTotals = { employeeId: Id; days: number; shifts: number; hours: number; pieces: number };

/** Итоги месяца по сотрудникам: последняя запись каждого дня. Для расчёта ожидаемой зарплаты и ведомости. */
export async function monthTotals(tx: Tx, employeeId: Id, month: string): Promise<MonthTotals> {
  const rows = await tx.select().from(timesheetEntries).where(and(eq(timesheetEntries.employeeId, employeeId),
    gte(timesheetEntries.workDate, monthStart(month)), lte(timesheetEntries.workDate, monthEnd(month)))).orderBy(timesheetEntries.id);
  const byDay = new Map(rows.map((r) => [r.workDate, r]));
  let shifts = 0; let hours = 0; let pieces = 0; let days = 0;
  for (const r of byDay.values()) {
    shifts += r.shifts; hours += r.hours; pieces += r.pieces;
    if (r.shifts > 0 || r.hours > 0) days += 1;
  }
  return { employeeId, days, shifts, hours, pieces };
}

export type ClosedEditRow = { id: number; employeeId: Id; employeeName: string; workDate: LocalDate; shifts: number; hours: number; reason: string | null; authorUserId: Id; createdAt: Date };

/** Правки закрытых табелей списком (M-73): учредитель и гл. бухгалтер. */
export async function listClosedTimesheetEdits(ctx: Ctx): Promise<Result<ClosedEditRow[]>> {
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return err('FORBIDDEN');
  return withTx(async (tx) => {
    const rows = await tx.select({ e: timesheetEntries, name: employees.fullName }).from(timesheetEntries).innerJoin(employees, eq(employees.id, timesheetEntries.employeeId))
      .where(eq(timesheetEntries.closedEdit, true)).orderBy(desc(timesheetEntries.id)).limit(200);
    return ok(rows.map(({ e, name }) => ({ id: e.id, employeeId: e.employeeId, employeeName: name, workDate: e.workDate, shifts: e.shifts, hours: e.hours,
      reason: e.reason, authorUserId: e.authorUserId, createdAt: e.createdAt })));
  });
}
