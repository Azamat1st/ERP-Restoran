// Чтение для экранов: форма смены точки на день и карточка отчёта дня.
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { cardTerminals, cashRegisters, cashShortages, dailyReports, deliveryAggregators, employees, expenseArticles, expenseTemplates, incomeArticles, shiftDrafts, shiftLines, shiftPinConfirmations, shifts, suppliers, zReports } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { fileKindsOf, type FileKind } from '@/domain/files';
import { catchFailure } from '@/domain/ledger/failure';
import { commissionPctAt } from '@/domain/money';
import { employeesAssignedAt, timesheetDayStatus } from '@/domain/payroll';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { computeGaps } from './formula';
import { businessTodayOf, canRead, canWork, dayEntryMode, loadPoint, pickedUpInShift, reportKey, requiredKinds, type Point } from './shared';
import type { DayTotal, EntryMode, ReportStatus, ShiftGap, ShiftKind, ShiftLineInput } from './types';

const uuid = z.uuid('errors.field.invalid');
const MAX_SUPPLIERS = 1000;

export type ShiftState = {
  id: Id; kind: ShiftKind; status: 'open' | 'submitted' | 'not_worked';
  /** Принято при открытии и «сдано прошлой сменой» — только у открытой смены (после слепого ввода). */
  openedCount: Money | null; handedOver: Money | null;
  /** Ожидаемая и разница — только после записи пересчёта закрытия. */
  closingCount: Money | null; expected: Money | null; diff: Money | null;
  /** Снято менеджером кассы в эту смену: входит в ожидаемый остаток (у сданной смены — 0, её итог уже записан). */
  pickedUp: Money;
  signed: boolean; notWorkedReason: string | null; lines: unknown[]; gaps: ShiftGap[];
  /** Режим ввода смены и суммы сданного итога дня (у полной смены — `null`). */
  entryMode: EntryMode; dayTotal: DayTotal | null;
};

/** Суммы итога дня из строк действующей ревизии смены. */
export function dayTotalOf(lines: { kind: string; amount: Money; terminalId: Id | null }[]): DayTotal {
  const card = lines.filter((l) => l.kind === 'revenue_card');
  return { cash: lines.filter((l) => l.kind === 'revenue_cash').reduce((a, l) => a + l.amount, 0), card: card.reduce((a, l) => a + l.amount, 0),
    byTerminal: card.map((l) => ({ terminalId: l.terminalId as Id, amount: l.amount })) };
}

const totalOf = (r: { id: Id; entryMode: EntryMode; status: string; currentRevision: number }, lines: (typeof shiftLines.$inferSelect)[]): DayTotal | null =>
  (r.entryMode === 'day_total' && r.status === 'submitted' ? dayTotalOf(lines.filter((l) => l.shiftId === r.id && l.revision === r.currentRevision)) : null);

export type ShiftFormData = {
  location: Pick<Point, 'id' | 'name' | 'shiftMode' | 'hasCashRegister'>;
  businessDate: LocalDate; reportId: Id | null; reportStatus: ReportStatus | 'none';
  /** Режим дня: `day_total` — экран «Итог дня» (Маркет без ККТ, день без смен или с итогом); у дня с полной сменой — `full`, даже если точка уже без ККТ. */
  entryMode: EntryMode;
  requiredKinds: ShiftKind[]; shifts: ShiftState[];
  refs: {
    registers: { id: Id; name: string }[]; terminals: { id: Id; label: string; pct: number | null }[]; aggregators: { id: Id; name: string; pct: number | null }[];
    templates: { id: Id; label: string; articleId: Id }[]; articles: { id: Id; name: string; systemCode: string | null; receiptPhotoMin: Money | null }[];
    /** Статьи прочего дохода для «прочий доход» в кассе: без «Аренды (доход)» (M-16). */
    incomeArticles: { id: Id; name: string; systemCode: string | null }[];
    suppliers: { id: Id; name: string }[]; employees: { id: Id; fullName: string; hasPin: boolean }[];
  };
  thresholds: { receiptPhotoMin: Money; cashDiscrepancyCommentMax: Money; payrollAdvanceWarnPct: number };
  currencySymbol: string; timezone: string;
};

const formSchema = z.object({ locationId: uuid, businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid').optional() });

/** Форма смены точки за день: смены, справочники точки (ККТ, терминалы, агрегаторы, шаблоны), черновик и «Что осталось заполнить». */
export async function getShiftForm(ctx: Ctx, input: z.input<typeof formSchema>): Promise<Result<ShiftFormData>> {
  const parsed = formSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!canWork(ctx, parsed.data.locationId)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const point = await loadPoint(tx, parsed.data.locationId);
    if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
    const settings = await getSettings();
    const businessDate = parsed.data.businessDate ?? (await businessTodayOf(ctx.now));
    const [report] = await tx.select().from(dailyReports).where(reportKey(point.id, businessDate));
    const rows = report ? await tx.select().from(shifts).where(eq(shifts.reportId, report.id)) : [];
    const drafts = rows.length ? await tx.select().from(shiftDrafts).where(inArray(shiftDrafts.shiftId, rows.map((r) => r.id))) : [];
    // подтверждения PIN авансов: форма, собранная заново из черновика, показывает аванс подтверждённым, как его запишет сдача (checkAdvances)
    const pinned = rows.length ? await tx.select({ shiftId: shiftPinConfirmations.shiftId, employeeId: shiftPinConfirmations.employeeId }).from(shiftPinConfirmations)
      .where(inArray(shiftPinConfirmations.shiftId, rows.map((r) => r.id))) : [];
    const totalIds = rows.filter((r) => r.entryMode === 'day_total').map((r) => r.id);
    const totalLines = totalIds.length ? await tx.select().from(shiftLines).where(inArray(shiftLines.shiftId, totalIds)) : [];
    const registers = await tx.select({ id: cashRegisters.id, name: cashRegisters.name }).from(cashRegisters).where(and(eq(cashRegisters.locationId, point.id), eq(cashRegisters.isActive, true))).orderBy(asc(cashRegisters.name));
    const terminalRows = await tx.select({ id: cardTerminals.id, reconCode: cardTerminals.reconCode }).from(cardTerminals).where(and(eq(cardTerminals.locationId, point.id), eq(cardTerminals.isActive, true))).orderBy(asc(cardTerminals.createdAt));
    const aggregatorRows = await tx.select({ id: deliveryAggregators.id, name: deliveryAggregators.name }).from(deliveryAggregators).where(eq(deliveryAggregators.isActive, true)).orderBy(asc(deliveryAggregators.name));
    const terminals = await Promise.all(terminalRows.map(async (t, i) => ({ id: t.id, label: t.reconCode ?? String(i + 1), pct: await commissionPctAt(tx, { terminalId: t.id }, businessDate) })));
    const aggregators = await Promise.all(aggregatorRows.map(async (a) => ({ ...a, pct: await commissionPctAt(tx, { aggregatorId: a.id }, businessDate) })));
    const timesheet = (await timesheetDayStatus(tx, { locationId: point.id, date: businessDate })).status;
    const pickedUp = new Map<Id, Money>();
    for (const r of rows) if (r.status === 'open' && r.entryMode === 'full') pickedUp.set(r.id, await pickedUpInShift(tx, point.id, r, ctx.now));
    const states = rows.map((r): ShiftState => {
      const draftLines = ((drafts.find((d) => d.shiftId === r.id)?.payload as { lines?: unknown[] } | undefined)?.lines ?? []) as ShiftLineInput[];
      const pending = requiredKinds(point.shiftMode).filter((k) => k !== r.kind && !rows.some((o) => o.kind === k && o.status !== 'open'));
      const counted = r.closingCount !== null;
      return { id: r.id, kind: r.kind, status: r.status, openedCount: r.openedCount, handedOver: r.openedCount === null ? null : r.handedOver, closingCount: r.closingCount,
        expected: counted ? r.expectedClosing : null, diff: counted ? r.diff : null, pickedUp: pickedUp.get(r.id) ?? 0, signed: Boolean(r.secondSignerWorkerId || r.secondSignerUserId), notWorkedReason: r.notWorkedReason,
        entryMode: r.entryMode, dayTotal: totalOf(r, totalLines),
        lines: draftLines.map((l) => (l.kind === 'advance' && pinned.some((p) => p.shiftId === r.id && p.employeeId === l.employeeId) ? { ...l, pinConfirmed: true } : l)), gaps: r.status !== 'open' ? [] : computeGaps({ registers: point.hasCashRegister ? registers : [], terminals, aggregators, lines: draftLines, openedCount: r.openedCount,
          closingCount: r.closingCount, signed: Boolean(r.secondSignerWorkerId || r.secondSignerUserId), timesheet, pendingShifts: pending }) };
    });
    const month = businessDate.slice(0, 7);
    const people = await employeesAssignedAt(tx, point.id, month);
    const pins = people.length ? await tx.select({ id: employees.id, workerId: employees.workerId }).from(employees).where(inArray(employees.id, people.map((p) => p.id))) : [];
    const templates = await tx.select({ id: expenseTemplates.id, label: expenseTemplates.label, articleId: expenseTemplates.articleId }).from(expenseTemplates)
      .where(and(eq(expenseTemplates.locationId, point.id), eq(expenseTemplates.isActive, true))).orderBy(asc(expenseTemplates.label));
    const articles = await tx.select({ id: expenseArticles.id, name: expenseArticles.name, systemCode: expenseArticles.systemCode, receiptPhotoMin: expenseArticles.receiptPhotoMin }).from(expenseArticles).where(eq(expenseArticles.isActive, true)).orderBy(asc(expenseArticles.name));
    const cashIncomeArticles = await tx.select({ id: incomeArticles.id, name: incomeArticles.name, systemCode: incomeArticles.systemCode }).from(incomeArticles)
      .where(and(eq(incomeArticles.isActive, true), eq(incomeArticles.isRent, false), isNull(incomeArticles.systemCode))).orderBy(asc(incomeArticles.name));
    const supplierRows = await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.isActive, true)).orderBy(asc(suppliers.name)).limit(MAX_SUPPLIERS);
    return ok({
      location: { id: point.id, name: point.name, shiftMode: point.shiftMode, hasCashRegister: point.hasCashRegister }, businessDate, reportId: report?.id ?? null,
      entryMode: dayEntryMode(point, rows), reportStatus: report?.status ?? 'none', requiredKinds: requiredKinds(point.shiftMode), shifts: states,
      refs: { registers, terminals, aggregators, templates, articles, incomeArticles: cashIncomeArticles, suppliers: supplierRows,
        employees: people.map((p) => ({ id: p.id, fullName: p.fullName, hasPin: Boolean(pins.find((x) => x.id === p.id)?.workerId) })) },
      thresholds: { receiptPhotoMin: settings.thresholds.receiptPhotoMin, cashDiscrepancyCommentMax: settings.thresholds.cashDiscrepancyCommentMax, payrollAdvanceWarnPct: settings.thresholds.payrollAdvanceWarnPct },
      currencySymbol: settings.currencySymbol, timezone: settings.timezone,
    });
  }));
}

export type DailyReportCard = {
  id: Id; locationId: Id; locationName: string; businessDate: LocalDate; status: ReportStatus; preliminary: boolean;
  totals: { cash: Money; card: Money; delivery: Money; refunds: Money; revenue: Money; commission: Money; expensesCash: Money; expensesDebt: Money; advances: Money };
  shifts: { id: Id; kind: ShiftKind; status: string; revision: number; openedCount: Money | null; handedOver: Money | null; closingCount: Money | null; expected: Money | null; diff: Money | null;
    diffComment: string | null; notWorkedReason: string | null; entryMode: EntryMode; dayTotal: DayTotal | null; submittedAt: string | null; clientSubmittedAt: string | null; lines: (typeof shiftLines.$inferSelect)[]; zReports: (typeof zReports.$inferSelect)[];
    /** Недостача смены: `pending` ждёт решения гл. бухгалтера или учредителя. */
    shortage: { amount: Money; status: 'pending' | 'write_off' | 'deduct'; comment: string | null } | null }[];
  missingKinds: ShiftKind[];
  /** Вид файлов Z и чеков расхода по `files.mime` (R48): у PDF карточка показывает ссылку, а не картинку. */
  fileKinds: Record<Id, FileKind>;
};

/** Карточка отчёта дня: смены, строки действующей ревизии, Z, итоги. Пока сданы не все смены — итог «предварительный». */
export async function getDailyReport(ctx: Ctx, input: { id: Id }): Promise<Result<DailyReportCard>> {
  if (!uuid.safeParse(input.id).success) return err('NOT_FOUND');
  return catchFailure(() => withTx(async (tx) => {
    const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, input.id));
    if (!report || !canRead(ctx, report.locationId)) return err('NOT_FOUND');
    const point = await loadPoint(tx, report.locationId);
    const rows = await tx.select().from(shifts).where(eq(shifts.reportId, report.id)).orderBy(asc(shifts.createdAt));
    const ids = rows.map((r) => r.id);
    const lines = ids.length ? await tx.select().from(shiftLines).where(inArray(shiftLines.shiftId, ids)).orderBy(asc(shiftLines.createdAt)) : [];
    const shortages = ids.length ? await tx.select().from(cashShortages).where(inArray(cashShortages.shiftId, ids)) : [];
    const zs = ids.length ? await tx.select().from(zReports).where(inArray(zReports.shiftId, ids)) : [];
    const cards = rows.map((r) => ({ id: r.id, kind: r.kind, status: r.status, revision: r.currentRevision, openedCount: r.openedCount, handedOver: r.handedOver, closingCount: r.closingCount,
      expected: r.expectedClosing, diff: r.diff, diffComment: r.diffComment, notWorkedReason: r.notWorkedReason, entryMode: r.entryMode, dayTotal: totalOf(r, lines), submittedAt: r.submittedAt?.toISOString() ?? null,
      clientSubmittedAt: r.clientSubmittedAt?.toISOString() ?? null, lines: lines.filter((l) => l.shiftId === r.id && l.revision === r.currentRevision), zReports: zs.filter((z) => z.shiftId === r.id && z.revision === r.currentRevision),
      shortage: shortages.filter((x) => x.shiftId === r.id).map((x) => ({ amount: x.amount, status: x.status, comment: x.comment }))[0] ?? null }));
    const active = cards.flatMap((c) => c.lines);
    const sum = (pick: (l: (typeof active)[number]) => boolean, field: 'amount' | 'commission' = 'amount') => active.filter(pick).reduce((a, l) => a + l[field], 0);
    const cash = sum((l) => l.kind === 'revenue_cash'); const card = sum((l) => l.kind === 'revenue_card'); const delivery = sum((l) => l.kind === 'revenue_delivery');
    const refunds = sum((l) => l.kind === 'refund');
    const missingKinds = requiredKinds(point?.shiftMode ?? 'single').filter((k) => !rows.some((r) => r.kind === k && r.status !== 'open'));
    const shownFiles = cards.flatMap((c) => [...c.zReports.map((z) => z.photoFileId), ...c.lines.flatMap((l) => (l.kind === 'expense' && l.photoFileId ? [l.photoFileId] : []))]);
    const fileKinds = await fileKindsOf(tx, shownFiles);
    return ok({ id: report.id, locationId: report.locationId, locationName: point?.name ?? '', businessDate: report.businessDate, status: report.status, preliminary: missingKinds.length > 0,
      totals: { cash, card, delivery, refunds, revenue: cash + card + delivery - refunds, commission: sum(() => true, 'commission'), expensesCash: sum((l) => l.kind === 'expense' && l.paidBy === 'cash'),
        expensesDebt: sum((l) => l.kind === 'expense' && l.paidBy === 'debt'), advances: sum((l) => l.kind === 'advance') }, shifts: cards, missingKinds, fileKinds });
  }));
}
