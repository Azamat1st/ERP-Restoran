// Статусы ведомости (M-78): Черновик → Проверено (гл. бухгалтер) → Утверждено (учредитель) → Выплачено → Закрыт.
// Правка после проверки — только новой записью с причиной: ведомость возвращается в «Черновик», ревизия растёт, снимки остаются.
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { payrollSheetLines, payrollSheets } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { approvalVacancy, assertPeriodOpen, closePeriod } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { cashDueOf, recordSheetOffsets, recordSheetOverpayments, reverseSheetOffsets } from '../payouts/settle';
import { isMonth } from '../shared';
import { loadFullRows } from './load';
import { scopeKeyOf } from '../timesheet';
import { SHEET_STATUSES, type FullSheetRow, type SheetStatus } from './types';

type SheetRecord = typeof payrollSheets.$inferSelect;

export async function ensureSheet(tx: Tx, now: Date, locationId: Id | null, month: string): Promise<SheetRecord> {
  await tx.insert(payrollSheets).values({ scopeKey: scopeKeyOf(locationId), locationId, month, status: 'draft', currentRevision: 0, createdAt: now }).onConflictDoNothing();
  const [sheet] = await tx.select().from(payrollSheets).where(and(eq(payrollSheets.scopeKey, scopeKeyOf(locationId)), eq(payrollSheets.month, month))).for('update');
  return sheet;
}

async function snapshot(tx: Tx, ctx: Ctx, sheet: SheetRecord, revision: number, status: SheetStatus, rows: readonly FullSheetRow[], reason: string | null): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(payrollSheetLines).values(rows.map((r) => ({ sheetId: sheet.id, revision, status, employeeId: r.employeeId, accrued: r.accrued, advances: r.advances,
    paid: r.paid, offset: r.offset, toPay: r.toPay, debtStart: r.debtStart, carry: r.carry, reason, authorUserId: ctx.actor.userId, createdAt: ctx.now })));
}

/** Данные изменились после последнего снимка (табель закрытого месяца, аванс…): на проверке видно, что ведомость уже не та. */
export async function driftSince(tx: Tx, sheet: SheetRecord, rows: readonly FullSheetRow[]): Promise<boolean> {
  if (sheet.currentRevision === 0) return false;
  const lines = await tx.select().from(payrollSheetLines).where(and(eq(payrollSheetLines.sheetId, sheet.id), eq(payrollSheetLines.revision, sheet.currentRevision)));
  const was = new Map(lines.map((l) => [l.employeeId, l]));
  if (was.size !== rows.length) return true;
  return rows.some((r) => {
    const l = was.get(r.employeeId);
    return !l || l.accrued !== r.accrued || l.advances !== r.advances || l.paid !== r.paid || l.offset !== r.offset || l.toPay !== r.toPay;
  });
}

/** Внутренняя: вернуть ведомость в «Черновик» с причиной (правка после проверки). Выплаченную и закрытую не трогает — отказ. */
export async function resetSheetToDraft(tx: Tx, ctx: Ctx, locationId: Id | null, month: string, reason: string): Promise<void> {
  const [existing] = await tx.select().from(payrollSheets).where(and(eq(payrollSheets.scopeKey, scopeKeyOf(locationId)), eq(payrollSheets.month, month))).for('update');
  if (!existing) return;
  if (existing.status === 'paid' || existing.status === 'closed') fail('CONFLICT', 'payroll.err.sheetLocked');
  if (existing.status === 'draft') return;
  const revision = existing.currentRevision + 1;
  await tx.update(payrollSheets).set({ status: 'draft', currentRevision: revision, lastReason: reason, checkedByUserId: null, checkedAt: null, approvedByUserId: null, approvedAt: null })
    .where(eq(payrollSheets.id, existing.id));
  await snapshot(tx, ctx, existing, revision, 'draft', await loadFullRows(tx, month, { locationId }), reason);
}

const statusSchema = z.object({
  locationId: z.uuid('errors.field.invalid').nullable(), month: z.string().refine(isMonth, 'errors.field.invalid'),
  to: z.enum(SHEET_STATUSES), expectedRevision: z.number().int().min(0),
  reason: z.string().trim().min(1, 'errors.field.required').max(500).optional(),
});

const ALLOWED: Record<SheetStatus, readonly SheetStatus[]> = { draft: ['checked'], checked: ['approved', 'draft'], approved: ['draft', 'paid'], paid: ['closed'], closed: [] };

/**
 * Перевод ведомости точки (`locationId` null — «Офис») за месяц. «Проверено» — гл. бухгалтер (учредитель — если роль пустует),
 * «Утверждено» — учредитель, назад в «Черновик» — с причиной, «Закрыт» — гл. бухгалтер. `expectedRevision` — ревизия, которую видел человек.
 */
export async function setSheetStatus(ctx: Ctx, input: z.input<typeof statusSchema>): Promise<Result<{ status: SheetStatus; revision: number }>> {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const sheet = await ensureSheet(tx, ctx.now, s.locationId, s.month);
    if (sheet.currentRevision !== s.expectedRevision) fail('CONFLICT', 'payroll.err.staleSheet');
    if (!ALLOWED[sheet.status as SheetStatus].includes(s.to)) fail('CONFLICT', 'payroll.err.sheetTransition');
    const vacancy = await approvalVacancy(tx, ctx.actor);
    if (s.to === 'checked' && !(ctx.actor.role === 'chief_accountant' || vacancy.chiefVacant)) fail('FORBIDDEN', 'payroll.err.checkByChief');
    if (s.to === 'approved' && (ctx.actor.role !== 'admin' || !can(ctx.actor, 'payroll.sheet.approve'))) fail('FORBIDDEN', 'payroll.err.approveByFounder');
    if (s.to === 'closed' && !can(ctx.actor, 'payroll.sheet.close')) fail('FORBIDDEN');
    if (s.to === 'paid' && !can(ctx.actor, 'payroll.payout.cash')) fail('FORBIDDEN');
    if (s.to === 'draft' && !s.reason) fail('VALIDATION', 'payroll.err.reasonRequired');
    const rows = await loadFullRows(tx, s.month, { locationId: s.locationId });
    // «Выплачено» и «Закрыт» ждут выплат: пока кому-то осталось выдать наличными, статус не двигается
    if (s.to === 'paid' && rows.some((r) => cashDueOf(r) > 0)) fail('CONFLICT', 'payroll.err.unpaidRemaining');
    if (s.to === 'approved' && (await driftSince(tx, sheet, rows))) fail('CONFLICT', 'payroll.err.sheetChanged');
    if (s.to === 'closed') await closePeriod(tx, ctx, { kind: 'payroll_month', scopeKey: scopeKeyOf(s.locationId), periodKey: s.month });
    const revision = sheet.currentRevision + 1;
    const marks = s.to === 'checked' ? { checkedByUserId: ctx.actor.userId, checkedAt: ctx.now }
      : s.to === 'approved' ? { approvedByUserId: ctx.actor.userId, approvedAt: ctx.now }
        : s.to === 'draft' ? { checkedByUserId: null, checkedAt: null, approvedByUserId: null, approvedAt: null } : {};
    await tx.update(payrollSheets).set({ status: s.to, currentRevision: revision, lastReason: s.reason ?? null, ...marks }).where(eq(payrollSheets.id, sheet.id));
    await snapshot(tx, ctx, sheet, revision, s.to, rows, s.reason ?? null);
    if (s.to === 'paid') await recordSheetOffsets(tx, ctx, sheet, rows, revision);
    if (s.to === 'closed') await recordSheetOverpayments(tx, ctx, sheet, rows);
    return ok({ status: s.to, revision });
  }));
}

/** Проверка периода для записи в ведомость: закрытый месяц отказывает. */
export const assertPayrollMonthOpen = (tx: Tx, locationId: Id | null, month: string): Promise<void> => assertPeriodOpen(tx, 'payroll_month', scopeKeyOf(locationId), month);

/** Внутренняя: служебный перевод ведомости (выплаты довели до «Выплачено» или отмена вернула в «Утверждено»): ревизия +1, снимок строк. Права проверяет вызывающий. */
export async function moveSheet(tx: Tx, ctx: Ctx, sheetId: Id, to: SheetStatus, reason: string | null): Promise<void> {
  const [sheet] = await tx.select().from(payrollSheets).where(eq(payrollSheets.id, sheetId)).for('update');
  if (!sheet) fail('NOT_FOUND');
  const rows = await loadFullRows(tx, sheet.month, { locationId: sheet.locationId });
  const revision = sheet.currentRevision + 1;
  await tx.update(payrollSheets).set({ status: to, currentRevision: revision, lastReason: reason }).where(eq(payrollSheets.id, sheet.id));
  await snapshot(tx, ctx, sheet, revision, to, rows, reason);
  if (to === 'paid') await recordSheetOffsets(tx, ctx, sheet, rows, revision);
  if (to === 'approved' && sheet.status === 'paid') await reverseSheetOffsets(tx, ctx, sheet, revision);
}
